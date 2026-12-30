<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\ShoppingList;
use App\Repository\ShoppingListProductRepository;
use App\Repository\ShoppingListRepository;
use App\Service\ActorIdResolver;
use App\Service\Input\DateInputParser;
use App\Service\NotificationGateway;
use App\Service\SharedResourceAccessService;
use App\Service\ShoppingListService;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\Exception\ValidationFailedException;
use Symfony\Component\Validator\Validator\ValidatorInterface;

#[AllowMockObjectsWithoutExpectations]
final class ShoppingListServiceTest extends TestCase
{
    private ShoppingListRepository&MockObject $listRepository;
    private ShoppingListProductRepository&Stub $productRepository;
    private EntityManagerInterface&Stub $em;
    private ValidatorInterface&Stub $validator;
    private ActorIdResolver&Stub $actorIdResolver;
    private ShoppingListService $service;

    protected function setUp(): void
    {
        $this->listRepository    = $this->createMock(ShoppingListRepository::class);
        $this->productRepository = self::createStub(ShoppingListProductRepository::class);
        $this->em                = self::createStub(EntityManagerInterface::class);
        $this->validator         = self::createStub(ValidatorInterface::class);
        $this->actorIdResolver   = self::createStub(ActorIdResolver::class);

        $this->actorIdResolver->method('resolve')->willReturn(456);

        $this->service = new ShoppingListService(
            $this->listRepository,
            $this->productRepository,
            $this->em,
            $this->validator,
            $this->actorIdResolver,
            new DateInputParser(),
            new SharedResourceAccessService(self::createStub(\MyDashboard\Shared\Sharing\ShareTargetVerifierInterface::class)),
            self::createStub(NotificationGateway::class),
        );
    }

    public function testFindAllByOwner(): void
    {
        $ownerId = 'owner-xyz';
        $list    = $this->makeList('My list', $ownerId);

        $this->listRepository
            ->expects($this->once())
            ->method('findAllAccessibleByUser')
            ->with($ownerId)
            ->willReturn([$list]);

        $result = $this->service->findAllByOwner($ownerId);

        $this->assertCount(1, $result);
        $this->assertSame($list, $result[0]);
    }

    public function testCreateShoppingList(): void
    {
        $ownerId = 'owner-1';
        $this->validator->method('validate')->willReturn(new ConstraintViolationList());
        $this->listRepository->expects($this->once())->method('save');

        $list = $this->service->create(['name' => 'Weekly shop', 'products' => []], $ownerId);

        $this->assertSame('Weekly shop', $list->getName());
        $this->assertSame($ownerId, $list->getOwnerId());
        $this->assertSame(456, $list->getCreatedBy());
    }

    public function testCreateWithProducts(): void
    {
        $ownerId = 'owner-2';
        $this->validator->method('validate')->willReturn(new ConstraintViolationList());
        $this->listRepository->method('save');

        $list = $this->service->create([
            'name'     => 'Groceries',
            'products' => [
                ['name' => 'Milk', 'qty' => 2],
                ['name' => 'Eggs', 'qty' => 12],
            ],
        ], $ownerId);

        $this->assertCount(2, $list->getProducts());
    }

    public function testCreateThrowsOnValidationFailure(): void
    {
        $violations = self::createStub(ConstraintViolationList::class);
        $violations->method('count')->willReturn(1);

        $this->validator->method('validate')->willReturn($violations);
        $this->listRepository->expects($this->never())->method('save');

        $this->expectException(ValidationFailedException::class);

        $this->service->create(['name' => ''], 'owner-1');
    }

    public function testDeleteMovesToTrash(): void
    {
        $list = $this->makeList('To delete', 'owner-1');

        $this->listRepository->expects($this->never())->method('remove');

        $this->service->delete($list);

        self::assertTrue($list->isInTrash());
    }

    public function testSerializeListReturnsExpectedStructure(): void
    {
        $list = $this->makeList('Test List', 'owner-5');

        $data = $this->service->serializeList($list);

        $this->assertArrayHasKey('id', $data);
        $this->assertArrayHasKey('name', $data);
        $this->assertArrayHasKey('products', $data);
        $this->assertArrayHasKey('createdAt', $data);
        $this->assertArrayHasKey('updatedAt', $data);
        $this->assertSame('Test List', $data['name']);
        $this->assertIsArray($data['products']);
    }

    private function makeList(string $name, string $ownerId): ShoppingList
    {
        $list = new ShoppingList();
        $list->setName($name);
        $list->setOwnerId($ownerId);

        return $list;
    }
}
