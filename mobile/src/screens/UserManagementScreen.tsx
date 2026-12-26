import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { assignableRoleSlugs } from '../auth/permissions';
import { useTranslation } from '../context/TranslationContext';
import api from '../api/api';
import { subscribeLive } from '../live/liveBus';
import { LIVE } from '../live/invalidate';
import { colors, spacing, fontSize, borderRadius, shadows } from '../theme';
import { Button } from '../components/ui';
import { apiErrorMessage } from '../api/errors';
import type { UserStatus } from '../api/contract';
import type { User } from '../types';

const STATUS_FILTERS: { value: '' | UserStatus; key: string; label: string }[] = [
  { value: '', key: 'users.filterAll', label: 'All' },
  { value: 'active', key: 'users.filterActive', label: 'Active' },
  { value: 'invited', key: 'users.filterInvited', label: 'Invited' },
  { value: 'inactive', key: 'users.filterInactive', label: 'Inactive' },
];

/** Default role for a new account: ROLE_USER when offered (never an elevated first entry). */
function defaultRole(roles: string[]): string {
  return roles.includes('ROLE_USER') ? 'ROLE_USER' : (roles[0] ?? 'ROLE_USER');
}

/* ─── Create User Modal ─── */
function CreateUserModal({
  visible,
  roles,
  onClose,
  onCreated,
}: {
  visible: boolean;
  roles: string[];
  onClose: () => void;
  onCreated: (u: User) => void;
}) {
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirm: '',
    role: defaultRole(roles),
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const set = (key: string, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function handleSubmit() {
    setError('');
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const data = await api.createUser({
        email: form.email.trim(),
        password: form.password,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        role: form.role,
      });
      onCreated(data.user);
      setForm({ firstName: '', lastName: '', email: '', password: '', confirm: '', role: defaultRole(roles) });
    } catch (err: any) {
      setError(apiErrorMessage(err, 'Failed to create user.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalContainer} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.modalScroll}>
          <Text style={styles.modalTitle}>Create New User</Text>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Text style={styles.label}>First Name</Text>
          <TextInput style={styles.input} value={form.firstName} onChangeText={(v) => set('firstName', v)} placeholder="Jan" />

          <Text style={styles.label}>Last Name</Text>
          <TextInput style={styles.input} value={form.lastName} onChangeText={(v) => set('lastName', v)} placeholder="Kowalski" />

          <Text style={styles.label}>Email *</Text>
          <TextInput style={styles.input} value={form.email} onChangeText={(v) => set('email', v)} placeholder="user@example.com" keyboardType="email-address" autoCapitalize="none" />

          <Text style={styles.label}>Password *</Text>
          <TextInput style={styles.input} value={form.password} onChangeText={(v) => set('password', v)} placeholder="Min. 8 characters" secureTextEntry />

          <Text style={styles.label}>Confirm Password *</Text>
          <TextInput style={styles.input} value={form.confirm} onChangeText={(v) => set('confirm', v)} placeholder="Repeat password" secureTextEntry />

          <Text style={styles.label}>Role</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.roleRow}>
            {roles.map((r) => (
              <TouchableOpacity
                key={r}
                style={[styles.roleChip, form.role === r && styles.roleChipActive]}
                onPress={() => set('role', r)}
              >
                <Text style={[styles.roleChipText, form.role === r && styles.roleChipTextActive]}>{r}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.modalActions}>
            <Button variant="secondary" onPress={onClose}>Cancel</Button>
            <Button loading={loading} onPress={handleSubmit}>Create User</Button>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ─── Edit User Modal ─── */
function EditUserModal({
  visible,
  user,
  roles,
  onClose,
  onSaved,
}: {
  visible: boolean;
  user: User | null;
  roles: string[];
  onClose: () => void;
  onSaved: (u: User) => void;
}) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [role, setRole] = useState('ROLE_USER');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) {
      setFirstName(user.firstName ?? '');
      setLastName(user.lastName ?? '');
      setRole(user.roles?.[0] ?? 'ROLE_USER');
    }
  }, [user]);

  async function handleSave() {
    if (!user) return;
    setLoading(true);
    try {
      const data = await api.updateUser(user.id, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        role,
      });
      onSaved(data.user ?? { ...user, firstName, lastName, roles: [role] });
    } catch (err: any) {
      Alert.alert('Error', apiErrorMessage(err, 'Failed to update user.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalContainer} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.modalScroll}>
          <Text style={styles.modalTitle}>Edit User</Text>
          <Text style={styles.subLabel}>{user?.email}</Text>

          <Text style={styles.label}>First Name</Text>
          <TextInput style={styles.input} value={firstName} onChangeText={setFirstName} />

          <Text style={styles.label}>Last Name</Text>
          <TextInput style={styles.input} value={lastName} onChangeText={setLastName} />

          <Text style={styles.label}>Role</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.roleRow}>
            {roles.map((r) => (
              <TouchableOpacity
                key={r}
                style={[styles.roleChip, role === r && styles.roleChipActive]}
                onPress={() => setRole(r)}
              >
                <Text style={[styles.roleChipText, role === r && styles.roleChipTextActive]}>{r}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.modalActions}>
            <Button variant="secondary" onPress={onClose}>Cancel</Button>
            <Button loading={loading} onPress={handleSave}>Save</Button>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ─── Main Screen ─── */
export default function UserManagementScreen() {
  const { user, hasPermission } = useAuth();
  const { t } = useTranslation();

  const [users, setUsers] = useState<User[]>([]);
  // L0: the spinner only before the first answer; search, filters, own changes and pull refresh keep the list
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const loadSeq = useRef(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [roles, setRoles] = useState<string[]>(['ROLE_USER']);
  // W6 (SEC-01): roles the actor may grant (create/edit forms); `roles` feeds the list filter.
  const [grantable, setGrantable] = useState<string[]>(['ROLE_USER']);
  const [statusFilter, setStatusFilter] = useState<'' | UserStatus>('');
  const [roleFilter, setRoleFilter] = useState('');
  const [pendingRequests, setPendingRequests] = useState(0);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const [createVisible, setCreateVisible] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);

  const canCreate = hasPermission('users.create');
  const canEdit = hasPermission('users.assign_roles');

  const loadUsers = useCallback(async () => {
    const mine = ++loadSeq.current;
    try {
      const data = await api.getUsers({
        page,
        perPage: 20,
        search,
        status: statusFilter || undefined,
        role: roleFilter || undefined,
      });
      if (mine !== loadSeq.current) return; // an older search answered late
      if (Array.isArray(data)) {
        setUsers(data);
        setTotalPages(1);
      } else {
        setUsers(data?.items ?? []);
        setTotalPages(Math.max(1, data?.pagination?.totalPages ?? 1));
      }
    } catch {
      // silent
    } finally {
      if (mine === loadSeq.current) setLoading(false);
    }
  }, [page, search, statusFilter, roleFilter]);

  // live bus (L0): a change of users refetches in the background
  useEffect(() => subscribeLive([LIVE.users], () => {
    void loadUsers();
  }), [loadUsers]);

  const pullRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadUsers();
    } finally {
      setRefreshing(false);
    }
  }, [loadUsers]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (canEdit) {
      api.getAccessSettings().then((d: any) => {
        // W6 (SEC-01): offer only roles the actor may grant (server answers 403 otherwise).
        if (Array.isArray(d?.roleDefinitions) && d.roleDefinitions.length) {
          const all = d.roleDefinitions.map((r: { slug: string }) => r.slug);
          const slugs = assignableRoleSlugs(d.roleDefinitions, user?.permissions);
          if (all.length) setRoles(all);
          if (slugs.length) setGrantable(slugs);
        } else if (Array.isArray(d?.roles) && d.roles.length) {
          setRoles(d.roles);
          setGrantable(d.roles);
        }
      }).catch(() => {});
    }
  }, [canEdit, user?.permissions]);

  // Access requests are handled in the web app; the counter only tells that some wait.
  useEffect(() => {
    if (!canCreate && !canEdit) return undefined;
    const load = () => {
      api
        .getAccessRequestCount()
        .then((d) => setPendingRequests(Number(d?.pending) || 0))
        .catch(() => {});
    };
    load();
    return subscribeLive([LIVE.users], load);
  }, [canCreate, canEdit]);

  async function handleResend(user: User) {
    setResendingId(user.id);
    try {
      await api.resendInvite(user.id);
      Alert.alert(
        t('users.inviteResent', 'Invitation sent'),
        t('users.inviteResentBody', 'A new invitation was sent to {email}.').replace('{email}', user.email),
      );
    } catch (err: unknown) {
      // 409: no longer "invited"; 429: 3 per hour (retryAfter in the message).
      const message =
        (err as { status?: number })?.status === 409
          ? t('users.inviteNotPending', 'This user is no longer waiting for an invitation.')
          : apiErrorMessage(err, 'Failed to resend the invitation.');
      Alert.alert('Error', message);
      if ((err as { status?: number })?.status === 409) loadUsers();
    } finally {
      setResendingId(null);
    }
  }

  function handleDelete(user: User) {
    Alert.alert(
      'Deactivate user?',
      `User ${user.email} will be soft deleted and marked as inactive.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Deactivate',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteUser(user.id);
              loadUsers();
            } catch (err: any) {
              Alert.alert('Error', apiErrorMessage(err, 'Failed to deactivate user.'));
            }
          },
        },
      ],
    );
  }

  const renderUser = ({ item }: { item: User }) => {
    const name = `${item.firstName ?? ''} ${item.lastName ?? ''}`.trim() || '—';
    const role = item.roles?.[0] ?? 'ROLE_USER';
    const isInactive = item.status === 'inactive';
    const isInvited = item.status === 'invited';
    const statusLabel = isInactive ? 'Inactive' : isInvited ? 'Invited' : 'Active';

    return (
      <View style={styles.userCard}>
        <View style={styles.userRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.userName}>{name}</Text>
            <Text style={styles.userEmail}>{item.email}</Text>
          </View>
          <View style={styles.userBadges}>
            <View style={[styles.statusBadge, isInactive ? styles.badgeInactive : styles.badgeActive]}>
              <Text style={styles.badgeText}>{statusLabel}</Text>
            </View>
            <Text style={styles.userRole}>{role}</Text>
          </View>
        </View>
        <View style={styles.userActions}>
          {canEdit && (
            <TouchableOpacity onPress={() => setEditUser(item)} style={styles.actionBtn}>
              <Text style={styles.actionBtnText}>Edit</Text>
            </TouchableOpacity>
          )}
          {canCreate && isInvited && (
            <TouchableOpacity
              onPress={() => handleResend(item)}
              disabled={resendingId === item.id}
              style={styles.actionBtn}
              accessibilityRole="button"
              accessibilityLabel={`${t('users.resendInvite', 'Resend invitation')} ${item.email}`}
              accessibilityState={{ disabled: resendingId === item.id, busy: resendingId === item.id }}
            >
              <Text style={styles.actionBtnText}>{t('users.resendInvite', 'Resend invitation')}</Text>
            </TouchableOpacity>
          )}
          {canEdit && !isInactive && (
            <TouchableOpacity onPress={() => handleDelete(item)} style={[styles.actionBtn, styles.actionBtnDanger]}>
              <Text style={[styles.actionBtnText, { color: colors.danger }]}>Deactivate</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.headerBar}>
        <Text style={styles.headerTitle}>{t('users.title', 'Users')}</Text>
        {canCreate && (
          <TouchableOpacity onPress={() => setCreateVisible(true)}>
            <Text style={styles.addBtn}>+ Add</Text>
          </TouchableOpacity>
        )}
      </View>

      {pendingRequests > 0 && (
        <Text style={styles.requestsBanner} accessibilityRole="summary">
          {t('users.pendingRequests', 'Pending access requests: {count}').replace('{count}', String(pendingRequests))}
        </Text>
      )}

      {/* Search */}
      <View style={styles.searchRow}>
        <TextInput
          style={styles.searchInput}
          placeholder={t('users.searchPlaceholder', 'Search by email or name')}
          placeholderTextColor={colors.textMuted}
          value={search}
          onChangeText={(v) => { setSearch(v); setPage(1); }}
          autoCapitalize="none"
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow} contentContainerStyle={styles.filterContent}>
        {STATUS_FILTERS.map((f) => (
          <TouchableOpacity
            key={f.value || 'all'}
            style={[styles.filterChip, statusFilter === f.value && styles.roleChipActive]}
            onPress={() => { setStatusFilter(f.value); setPage(1); }}
            accessibilityRole="button"
            accessibilityState={{ selected: statusFilter === f.value }}
            accessibilityLabel={`${t('users.filterStatus', 'Status')}: ${t(f.key, f.label)}`}
          >
            <Text style={[styles.roleChipText, statusFilter === f.value && styles.roleChipTextActive]}>{t(f.key, f.label)}</Text>
          </TouchableOpacity>
        ))}
        {canEdit && roles.length > 1 && roles.map((r) => (
          <TouchableOpacity
            key={r}
            style={[styles.filterChip, roleFilter === r && styles.roleChipActive]}
            onPress={() => { setRoleFilter(roleFilter === r ? '' : r); setPage(1); }}
            accessibilityRole="button"
            accessibilityState={{ selected: roleFilter === r }}
            accessibilityLabel={`${t('users.filterRole', 'Role')}: ${r}`}
          >
            <Text style={[styles.roleChipText, roleFilter === r && styles.roleChipTextActive]}>{r}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>
      ) : (
        <FlatList
          data={users}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderUser}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullRefresh} />}
          ListEmptyComponent={<Text style={styles.emptyText}>{t('users.noUsers', 'No users found.')}</Text>}
        />
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <View style={styles.pagination}>
          <TouchableOpacity disabled={page <= 1} onPress={() => setPage((p) => p - 1)}>
            <Text style={[styles.pageBtn, page <= 1 && styles.pageBtnDisabled]}>← Prev</Text>
          </TouchableOpacity>
          <Text style={styles.pageMeta}>{page} / {totalPages}</Text>
          <TouchableOpacity disabled={page >= totalPages} onPress={() => setPage((p) => p + 1)}>
            <Text style={[styles.pageBtn, page >= totalPages && styles.pageBtnDisabled]}>Next →</Text>
          </TouchableOpacity>
        </View>
      )}

      <CreateUserModal visible={createVisible} roles={grantable} onClose={() => setCreateVisible(false)} onCreated={() => { setCreateVisible(false); loadUsers(); }} />
      <EditUserModal visible={!!editUser} user={editUser} roles={grantable} onClose={() => setEditUser(null)} onSaved={() => { setEditUser(null); loadUsers(); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  headerBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    backgroundColor: colors.surface, ...shadows.sm,
  },
  headerTitle: { fontSize: fontSize.xl, fontWeight: '700', color: colors.text },
  addBtn: { fontSize: fontSize.md, color: colors.primary, fontWeight: '600' },
  searchRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  searchInput: {
    backgroundColor: colors.surface, borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    fontSize: fontSize.md, color: colors.text, ...shadows.sm,
  },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  list: { padding: spacing.md },
  emptyText: { textAlign: 'center', color: colors.textMuted, marginTop: spacing.xxl, fontSize: fontSize.md },
  userCard: {
    backgroundColor: colors.surface, borderRadius: borderRadius.lg,
    padding: spacing.lg, marginBottom: spacing.sm, ...shadows.sm,
  },
  userRow: { flexDirection: 'row', alignItems: 'center' },
  userName: { fontSize: fontSize.md, fontWeight: '600', color: colors.text },
  userEmail: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  userBadges: { alignItems: 'flex-end' },
  statusBadge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: borderRadius.full },
  badgeActive: { backgroundColor: '#dcfce7' },
  badgeInactive: { backgroundColor: '#fee2e2' },
  badgeText: { fontSize: fontSize.xs, fontWeight: '600' },
  userRole: { fontSize: fontSize.xs, color: colors.textMuted, marginTop: 4 },
  userActions: { flexDirection: 'row', marginTop: spacing.sm, gap: spacing.md },
  actionBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md },
  requestsBanner: {
    marginHorizontal: spacing.md, marginTop: spacing.sm, padding: spacing.md,
    borderRadius: borderRadius.md, backgroundColor: '#eff6ff', color: colors.primary,
    fontSize: fontSize.sm, fontWeight: '600', overflow: 'hidden',
  },
  filterRow: { flexGrow: 0 },
  filterContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm, alignItems: 'center' },
  filterChip: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.full,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, marginRight: spacing.sm,
  },
  actionBtnDanger: {},
  actionBtnText: { fontSize: fontSize.sm, color: colors.primary, fontWeight: '600' },
  pagination: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
    paddingVertical: spacing.md, gap: spacing.lg,
  },
  pageBtn: { fontSize: fontSize.md, color: colors.primary, fontWeight: '600' },
  pageBtnDisabled: { color: colors.textMuted },
  pageMeta: { fontSize: fontSize.sm, color: colors.textSecondary },

  // Modal styles
  modalContainer: { flex: 1, backgroundColor: colors.background },
  modalScroll: { padding: spacing.xxl },
  modalTitle: { fontSize: fontSize.xxl, fontWeight: '700', color: colors.text, marginBottom: spacing.lg },
  subLabel: { fontSize: fontSize.md, color: colors.textSecondary, marginBottom: spacing.lg },
  label: { fontSize: fontSize.sm, fontWeight: '600', color: colors.text, marginBottom: spacing.xs, marginTop: spacing.md },
  input: {
    backgroundColor: colors.surface, borderRadius: borderRadius.lg, borderWidth: 1,
    borderColor: colors.border, paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    fontSize: fontSize.md, color: colors.text,
  },
  roleRow: { marginTop: spacing.xs, marginBottom: spacing.md },
  roleChip: {
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: borderRadius.full,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, marginRight: spacing.sm,
  },
  roleChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  roleChipText: { fontSize: fontSize.sm, color: colors.text },
  roleChipTextActive: { color: '#fff' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md, marginTop: spacing.xxl },
  errorText: { color: colors.danger, fontSize: fontSize.sm, marginBottom: spacing.md, backgroundColor: '#fee2e2', padding: spacing.md, borderRadius: borderRadius.md },
});
