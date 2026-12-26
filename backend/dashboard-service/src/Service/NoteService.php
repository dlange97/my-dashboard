<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Note;
use App\Repository\NoteRepository;
use App\Sanitizer\HtmlNestingGuard;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Message\ResourceShared;
use MyDashboard\Shared\Validation\Violation;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Validator\Exception\ValidationFailedException;
use Symfony\Component\Validator\Validator\ValidatorInterface;

final class NoteService
{
    /** Raw note HTML accepted from the client (bytes); the TEXT column holds 65 535 bytes. */
    public const MAX_CONTENT_BYTES = 60000;

    /** Content after sanitizing must still fit the TEXT column (bytes). */
    private const MAX_STORED_BYTES = 65535;

    /** Deepest element nesting accepted (SEC-03). TipTap output is a few levels deep. */
    public const MAX_NESTING_DEPTH = 64;

    /** Most opening tags accepted, whatever their nesting (W6-02, second fence next to the depth). */
    public const MAX_TAG_COUNT = 5000;

    public function __construct(
        private readonly NoteRepository $repository,
        private readonly EntityManagerInterface $em,
        private readonly ValidatorInterface $validator,
        private readonly ActorIdResolver $actorIdResolver,
        private readonly SharedResourceAccessService $sharedResourceAccessService,
        private readonly NotificationGateway $notificationGateway,
        #[Target('note_content')]
        private readonly HtmlSanitizerInterface $noteContentSanitizer,
    ) {
    }

    /** @return Note[] */
    public function findAllByOwner(string $ownerId): array
    {
        return $this->repository->findAllAccessibleByUser($ownerId);
    }

    /**
     * @param array{title: string, content?: string, color?: string} $data
     * @throws ValidationFailedException
     */
    public function create(array $data, string $ownerId): Note
    {
        $note = new Note();
        $note->setTitle(trim($data['title']));
        $note->setContent($this->sanitizeContent($data['content'] ?? ''));
        $note->setColor($this->normalizeColor($data['color'] ?? null));
        $note->setOwnerId($ownerId);
        $actorId = $this->actorIdResolver->resolve($ownerId);
        $note->setCreatedBy($actorId);
        $note->setUpdatedBy($actorId);

        $this->validate($note);
        $this->repository->save($note, true);

        return $note;
    }

    /**
     * @param array{title?: string, content?: string, color?: string} $data
     * @throws ValidationFailedException
     */
    public function update(Note $note, array $data, string $ownerId): Note
    {
        if (isset($data['title'])) {
            $note->setTitle(trim($data['title']));
        }
        if (array_key_exists('content', $data)) {
            $note->setContent($this->sanitizeContent($data['content']));
        }
        if (array_key_exists('color', $data)) {
            $note->setColor($this->normalizeColor($data['color']));
        }
        $note->setUpdatedBy($this->actorIdResolver->resolve($ownerId));

        $this->validate($note);
        $this->em->flush();

        return $note;
    }

    /** Moves to the trash (K6); purged after 30 days by app:purge-trash. */
    public function delete(Note $note): void
    {
        $note->moveToTrash(new \DateTimeImmutable());
        $this->em->flush();
    }

    /**
     * Trash of the owner only (K6), newest first.
     *
     * @return array{items: list<Note>, total: int}
     */
    public function findTrash(string $ownerId, PageRequest $page): array
    {
        /** @var array{items: list<Note>, total: int} $result */
        $result = $this->repository->findTrashPageByOwner($ownerId, $page->perPage, $page->offset());

        return $result;
    }

    /** @throws NotFoundHttpException when the Note is not in the trash of this owner */
    public function restore(int $id, string $ownerId): Note
    {
        $note = $this->repository->findInTrashOfOwner($id, $ownerId);
        if (!$note instanceof Note) {
            throw new NotFoundHttpException('Note not found in trash.');
        }

        $note->restoreFromTrash();
        $note->setUpdatedBy($this->actorIdResolver->resolve($ownerId));
        $this->em->flush();

        return $note;
    }

    public function shareWithUser(Note $note, string $userId, string $actorId): Note
    {
        $normalizedUserId = $this->sharedResourceAccessService->normalizeShareTarget(
            $note,
            $userId,
            'Owner already has access to this note.',
        );
        if ($normalizedUserId === null) {
            return $note; // already shared: no write, no second ResourceShared
        }

        $note->addSharedUserId($normalizedUserId);
        $note->setUpdatedBy($this->actorIdResolver->resolve($actorId));
        $this->em->flush();
        $this->notificationGateway->notifyResourceShared(
            ResourceShared::TYPE_NOTE,
            (string) $note->getId(),
            (string) $note->getTitle(),
            $normalizedUserId,
            $actorId,
            $note->getInstanceId(),
        );

        return $note;
    }

    public function unshareWithUser(Note $note, string $userId, string $actorId): Note
    {
        $note->removeSharedUserId($userId);
        $note->setUpdatedBy($this->actorIdResolver->resolve($actorId));
        $this->em->flush();

        return $note;
    }

    public function assertOwner(Note $note, string $ownerId): void
    {
        $this->sharedResourceAccessService->assertOwner($note, $ownerId, 'You do not own this note.');
    }

    public function assertAccessible(Note $note, string $userId): void
    {
        $this->sharedResourceAccessService->assertAccessible($note, $userId, 'You do not have access to this note.');
    }

    /** @return array<string, mixed> */
    public function serialize(Note $note): array
    {
        return [
            'id'                => $note->getId(),
            'version'           => $note->getVersion(),
            'title'             => $note->getTitle(),
            'content'           => $note->getContent(),
            'color'             => $note->getColor(),
            'ownerId'           => $note->getOwnerId(),
            'sharedWithUserIds' => $note->getSharedWithUserIds(),
            'createdBy'         => $note->getCreatedBy(),
            'createdAt'         => $note->getCreatedAt()?->format('c'),
            'updatedAt'         => $note->getUpdatedAt()?->format('c'),
            'deletedAt'         => $note->getDeletedAt()?->format('c'),
        ];
    }

    /**
     * Server-side allow-list for note HTML (XSS); mirrors the web sanitizeRichText.js.
     *
     * SEC-03/SEC-17: size and nesting are validated BEFORE the DOM sanitizer runs (a 30 000 level
     * tree used to kill the PHP worker), and the result must still fit the TEXT column.
     *
     * @throws ValidationFailedException
     */
    private function sanitizeContent(mixed $value): string
    {
        if (!is_string($value)) {
            return '';
        }

        $value = trim($value);
        if (strlen($value) > self::MAX_CONTENT_BYTES) {
            throw Violation::exception('content', sprintf('Content must not exceed %d bytes.', self::MAX_CONTENT_BYTES));
        }
        // W9R-01: independent of the guard's tokenizer (and of the parser): raw `<letter` count bounds the DOM any parser builds.
        if (HtmlNestingGuard::rawTagStarts($value) > self::MAX_TAG_COUNT) {
            throw Violation::exception('content', sprintf('Content must not contain more than %d elements.', self::MAX_TAG_COUNT));
        }
        [$depth, $tags] = HtmlNestingGuard::measure($value, self::MAX_NESTING_DEPTH, self::MAX_TAG_COUNT);
        if ($depth > self::MAX_NESTING_DEPTH) {
            throw Violation::exception('content', sprintf('Content must not nest elements deeper than %d levels.', self::MAX_NESTING_DEPTH));
        }
        if ($tags > self::MAX_TAG_COUNT) {
            throw Violation::exception('content', sprintf('Content must not contain more than %d elements.', self::MAX_TAG_COUNT));
        }

        $clean = trim($this->noteContentSanitizer->sanitize($value));
        // W6C-01: second fence, the sanitized (normalized) output must respect the same limit.
        [$cleanDepth] = HtmlNestingGuard::measure($clean, self::MAX_NESTING_DEPTH);
        if ($cleanDepth > self::MAX_NESTING_DEPTH) {
            throw Violation::exception('content', sprintf('Content must not nest elements deeper than %d levels.', self::MAX_NESTING_DEPTH));
        }
        if (strlen($clean) > self::MAX_STORED_BYTES) {
            throw Violation::exception('content', 'Content is too long after sanitizing.');
        }

        return $clean;
    }

    private function normalizeColor(mixed $value): string
    {
        if (!is_string($value)) {
            return '#fef3c7';
        }

        $color = trim($value);
        if (preg_match('/^#[0-9a-fA-F]{6}$/', $color) === 1) {
            return strtolower($color);
        }

        return '#fef3c7';
    }

    /** @throws ValidationFailedException */
    private function validate(Note $note): void
    {
        $errors = $this->validator->validate($note);
        if (count($errors) > 0) {
            throw new ValidationFailedException($note, $errors);
        }
    }
}
