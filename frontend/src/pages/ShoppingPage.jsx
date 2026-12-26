import React, { useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "../context/TranslationContext";
import { useAuth } from "../context/AuthContext";
import { useShopping } from "../hooks/useShopping";
import { useShareModal } from "../hooks/useShareModal";
import { MQ, useMediaQuery } from "../hooks/useMediaQuery";
import {
  Button,
  CardSkeleton,
  Dialog,
  ErrorState,
  ListSkeleton,
  PageHeader,
  QueryBoundary,
  useConfirm,
  useToast,
} from "../components/ui";
import ShareUserModal from "../components/ui/ShareUserModal";
import ShoppingListsIndex from "../components/shoppinglist/ShoppingListsIndex";
import ShoppingListDetail from "../components/shoppinglist/ShoppingListDetail";
import ListMetaForm from "../components/shoppinglist/ListMetaForm";
import "../components/shoppinglist/shopping.css";

/**
 * /shopping and /shopping/:listId. ≥1024 px: master-detail; below: two
 * screens (index → detail with "← Shopping").
 */
export default function ShoppingPage() {
  const { listId } = useParams();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const wide = useMediaQuery(MQ.lg);
  const shopping = useShopping();
  const share = useShareModal();
  const [filter, setFilter] = useState("active");
  const [creating, setCreating] = useState(false);
  const canManage = hasPermission("shopping.manage");

  // Old links (?listId=12) keep working.
  const legacyId = searchParams.get("listId");
  if (!listId && legacyId) return <Navigate to={`/shopping/${encodeURIComponent(legacyId)}`} replace />;

  const selected = listId ? shopping.lists.find((list) => String(list.id) === String(listId)) : null;
  const showIndex = wide || !listId;
  const showDetail = Boolean(listId);

  const handleDelete = async (list) => {
    const ok = await confirm({
      title: t("shopping.delete.title", "Delete the list “{name}”?", { name: list.name }),
      message: t(
        "shopping.delete.body",
        "The list and its products will be deleted for everyone it is shared with.",
      ),
      confirmLabel: t("shopping.delete.confirm", "Delete list"),
    });
    if (!ok) return;
    await shopping.deleteList(list);
    navigate("/shopping");
  };

  const handleShare = async (selectedUser) => {
    if (!share.shareTarget || !selectedUser?.id) return;
    try {
      await shopping.share(share.shareTarget, selectedUser.id);
      share.closeShareModal();
      toast.success(t("share.done", "Shared."));
    } catch {
      toast.error(t("share.error", "Couldn't share."));
    }
  };

  const newListButton = canManage && (
    <Button iconStart="+" onClick={() => setCreating(true)}>
      {t("shopping.newList", "New list")}
    </Button>
  );

  return (
    <div className={`shopping-page${wide ? " is-wide" : ""}`}>
      <PageHeader
        title={t("shopping.title", "Shopping")}
        back={!wide && listId ? { to: "/shopping", label: t("shopping.backToLists", "Back to lists") } : undefined}
        actions={showIndex ? newListButton : undefined}
      />

      <QueryBoundary
        query={shopping.query}
        loading={
          <div className="shopping-layout">
            {showIndex && <ListSkeleton rows={4} />}
            {showDetail && <CardSkeleton lines={5} />}
          </div>
        }
      >
        {() => (
          <div className="shopping-layout">
            {showIndex && (
              <nav className="shopping-layout__index" aria-label={t("shopping.lists", "Lists")}>
                <ShoppingListsIndex
                  lists={shopping.lists}
                  filter={filter}
                  onFilterChange={setFilter}
                  selectedId={listId}
                  emptyAction={newListButton}
                />
              </nav>
            )}
            {showDetail && (
              <div className="shopping-layout__detail">
                {selected ? (
                  <ShoppingListDetail
                    key={selected.id}
                    list={selected}
                    canManage={canManage}
                    canShare={canManage && selected.ownerId === user?.id}
                    shopping={shopping}
                    onShare={share.openShareModal}
                    onDelete={handleDelete}
                  />
                ) : (
                  <ErrorState
                    error={{ status: 404 }}
                    title={t("shopping.notFound.title", "List not found")}
                    body={t(
                      "shopping.notFound.body",
                      "It may have been deleted or is no longer shared with you.",
                    )}
                    action={
                      <Link to="/shopping" className="btn btn--secondary btn--sm">
                        ← {t("shopping.backToLists", "Back to lists")}
                      </Link>
                    }
                  />
                )}
              </div>
            )}
            {wide && !listId && (
              <div className="shopping-layout__detail shopping-layout__placeholder">
                <p>{t("shopping.pickList", "Choose a list on the left.")}</p>
              </div>
            )}
          </div>
        )}
      </QueryBoundary>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={t("shopping.newList", "New list")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              {t("common.cancel", "Cancel")}
            </Button>
            <Button type="submit" form="new-list-form">
              {t("shopping.create", "Create list")}
            </Button>
          </>
        }
      >
        {creating && (
          <ListMetaForm
            id="new-list-form"
            onSubmit={async (meta) => {
              const created = await shopping.createList(meta);
              setCreating(false);
              navigate(`/shopping/${created.id}`);
            }}
          />
        )}
      </Dialog>

      <ShareUserModal
        isOpen={Boolean(share.shareTarget)}
        title={t("shopping.shareTitle", "Share shopping list")}
        loading={share.shareUsersLoading}
        users={share.shareUsers}
        search={share.shareSearch}
        onSearchChange={share.setShareSearch}
        currentUserId={user?.id}
        alreadySharedUserIds={share.shareTarget?.sharedWithUserIds ?? []}
        onClose={share.closeShareModal}
        onConfirm={handleShare}
      />
      {confirmDialog}
    </div>
  );
}
