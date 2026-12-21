import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { Avatar } from "../../../src/components/Avatar";
import { InvitationStatusChip } from "../../../src/components/InvitationStatusChip";
import { COLORS } from "../../../src/constants/colors";
import {
  createCircleInviteLink,
  fetchCircleInvitations,
  inviteCircleUser,
  searchInvitableUsers,
} from "../../../src/services/circleInvitations";
import type {
  CircleInvitation,
  CreatedCircleInvitation,
  InvitableUser,
  InviteMethod,
} from "../../../src/types/circleInvitation";
import { logCircleError } from "../../../src/utils/circleErrors";
import {
  buildInviteQuery,
  describeInviteError,
  formatInvitationExpiry,
  INVITE_METHODS,
  inviteeLabel,
} from "../../../src/utils/circleInvitations";

export default function CircleInviteScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const [method, setMethod] = useState<InviteMethod>("username");
  const [query, setQuery] = useState("");
  const [inputError, setInputError] = useState("");
  const [searching, setSearching] = useState(false);
  // null until the first search has run.
  const [results, setResults] = useState<InvitableUser[] | null>(null);
  const [searchedFor, setSearchedFor] = useState("");
  const [searchError, setSearchError] = useState("");
  const [knownUsers, setKnownUsers] = useState<Record<string, InvitableUser>>(
    {}
  );

  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, CreatedCircleInvitation>>({});
  const [sendErrors, setSendErrors] = useState<Record<string, string>>({});

  const [link, setLink] = useState<CreatedCircleInvitation | null>(null);
  const [creatingLink, setCreatingLink] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [copied, setCopied] = useState(false);

  const [invitations, setInvitations] = useState<CircleInvitation[]>([]);
  const [invitationsLoading, setInvitationsLoading] = useState(true);
  const [invitationsError, setInvitationsError] = useState("");

  const loadInvitations = useCallback(async () => {
    if (!circleId) {
      setInvitationsLoading(false);
      return;
    }
    setInvitationsError("");
    try {
      const page = await fetchCircleInvitations(circleId);
      setInvitations(page.invitations);
    } catch (error) {
      logCircleError("circle invitations load", error);
      setInvitationsError(describeInviteError(error));
    } finally {
      setInvitationsLoading(false);
    }
  }, [circleId]);

  useEffect(() => {
    void loadInvitations();
  }, [loadInvitations]);

  const selectMethod = (next: InviteMethod) => {
    setMethod(next);
    setQuery("");
    setInputError("");
    setSearchError("");
    setResults(null);
  };

  const handleSearch = async () => {
    if (!circleId || searching) return;
    const parsed = buildInviteQuery(method, query);
    if (!parsed.ok) {
      setInputError(parsed.message);
      return;
    }
    setInputError("");
    setSearchError("");
    setSearching(true);
    try {
      const page = await searchInvitableUsers(circleId, parsed.query);
      setResults(page.users);
      setSearchedFor(parsed.query);
      setKnownUsers((prev) => {
        const next = { ...prev };
        for (const user of page.users) next[user.address] = user;
        return next;
      });
    } catch (error) {
      logCircleError("circle invite search", error);
      setResults(null);
      setSearchError(describeInviteError(error));
    } finally {
      setSearching(false);
    }
  };

  const handleInvite = async (user: InvitableUser) => {
    if (!circleId || sendingTo) return;
    setSendingTo(user.address);
    setSendErrors((prev) => {
      const next = { ...prev };
      delete next[user.address];
      return next;
    });
    try {
      const created = await inviteCircleUser(circleId, user.address);
      setSent((prev) => ({ ...prev, [user.address]: created }));
      void loadInvitations();
    } catch (error) {
      logCircleError("circle invite send", error);
      setSendErrors((prev) => ({
        ...prev,
        [user.address]: describeInviteError(error),
      }));
    } finally {
      setSendingTo(null);
    }
  };

  const linkUrl = link?.web_fallback ?? link?.deep_link ?? "";

  const handleCreateLink = async () => {
    if (!circleId || creatingLink) return;
    setCreatingLink(true);
    setLinkError("");
    setCopied(false);
    try {
      setLink(await createCircleInviteLink(circleId));
      void loadInvitations();
    } catch (error) {
      logCircleError("circle invite link", error);
      setLinkError(describeInviteError(error));
    } finally {
      setCreatingLink(false);
    }
  };

  const handleCopyLink = async () => {
    if (!linkUrl) return;
    await Clipboard.setStringAsync(linkUrl);
    setCopied(true);
  };

  const handleShareLink = async () => {
    if (!linkUrl) return;
    try {
      await Share.share({ message: `Join my Zaps Circle: ${linkUrl}` });
    } catch (error) {
      logCircleError("circle invite link share", error);
    }
  };

  const activeMethod =
    INVITE_METHODS.find((option) => option.value === method) ??
    INVITE_METHODS[0];

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Invite Members</Text>
        <View style={styles.iconButton} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {/* ── Find a user ─────────────────────────────────────────────── */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Invite a Zaps user</Text>
          <View style={styles.methodRow}>
            {INVITE_METHODS.map((option) => {
              const selected = option.value === method;
              return (
                <TouchableOpacity
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityLabel={`Invite by ${option.label.toLowerCase()}`}
                  accessibilityState={{ selected }}
                  onPress={() => selectMethod(option.value)}
                  style={[styles.methodChip, selected && styles.methodChipOn]}
                >
                  <Text
                    style={[
                      styles.methodChipText,
                      selected && styles.methodChipTextOn,
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.searchRow}>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder={activeMethod.placeholder}
              placeholderTextColor="#9CA3AF"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={
                method === "email"
                  ? "email-address"
                  : method === "phone"
                    ? "phone-pad"
                    : "default"
              }
              returnKeyType="search"
              onSubmitEditing={() => void handleSearch()}
              accessibilityLabel={`Search by ${activeMethod.label.toLowerCase()}`}
            />
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Search users"
              onPress={() => void handleSearch()}
              disabled={searching}
              style={styles.searchButton}
            >
              {searching ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Ionicons name="search" size={20} color={COLORS.white} />
              )}
            </TouchableOpacity>
          </View>
          {method !== "username" ? (
            <Text style={styles.hint}>
              Only users who verified this {method} can be found this way.
            </Text>
          ) : null}

          {inputError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {inputError}
            </Text>
          ) : null}
          {searchError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {searchError}
            </Text>
          ) : null}

          {results !== null && results.length === 0 ? (
            <View style={styles.notice} accessibilityRole="alert">
              <Ionicons
                name="person-remove-outline"
                size={18}
                color="#B45309"
              />
              <Text style={styles.noticeText}>
                No Zaps user found for &quot;{searchedFor}&quot;. Check the{" "}
                {method} and try again, or share an invitation link instead.
              </Text>
            </View>
          ) : null}

          {(results ?? []).map((user) => {
            const created = sent[user.address];
            const name = user.display_name || user.username;
            return (
              <View key={user.address} style={styles.userBlock}>
                <View style={styles.userRow}>
                  <Avatar uri={user.avatar_url} name={name} size={40} />
                  <View style={styles.userText}>
                    <Text style={styles.userName} numberOfLines={1}>
                      {name}
                    </Text>
                    <Text style={styles.userHandle} numberOfLines={1}>
                      @{user.username}
                    </Text>
                  </View>
                  {created ? (
                    <InvitationStatusChip status={created.invitation.status} />
                  ) : (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`Invite ${user.username}`}
                      onPress={() => void handleInvite(user)}
                      disabled={sendingTo !== null}
                      style={styles.inviteButton}
                    >
                      {sendingTo === user.address ? (
                        <ActivityIndicator size="small" color={COLORS.white} />
                      ) : (
                        <Text style={styles.inviteButtonText}>Invite</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
                {created?.reused_existing ? (
                  <Text style={styles.hint}>
                    @{user.username} already has a pending invitation.
                  </Text>
                ) : null}
                {sendErrors[user.address] ? (
                  <Text style={styles.errorText} accessibilityRole="alert">
                    {sendErrors[user.address]}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* ── Shareable link ──────────────────────────────────────────── */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Share an invitation link</Text>
          {link ? (
            <>
              <Text style={styles.linkText} selectable>
                {linkUrl}
              </Text>
              <View style={styles.linkActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Copy invitation link"
                  onPress={() => void handleCopyLink()}
                  style={styles.secondaryButton}
                >
                  <Ionicons
                    name="copy-outline"
                    size={18}
                    color={COLORS.primary}
                  />
                  <Text style={styles.secondaryButtonText}>
                    {copied ? "Copied" : "Copy"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Share invitation link"
                  onPress={() => void handleShareLink()}
                  style={styles.secondaryButton}
                >
                  <Ionicons
                    name="share-outline"
                    size={18}
                    color={COLORS.primary}
                  />
                  <Text style={styles.secondaryButtonText}>Share</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.hint}>
                {formatInvitationExpiry(link.invitation.expires_at)}. Anyone
                with the link can join.
              </Text>
            </>
          ) : (
            <Text style={styles.hint}>
              Create a link that anyone can open in Zaps to join this circle.
            </Text>
          )}
          {linkError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {linkError}
            </Text>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={link ? "Create a new link" : "Create link"}
            onPress={() => void handleCreateLink()}
            disabled={creatingLink}
            style={styles.primaryButton}
          >
            {creatingLink ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Text style={styles.primaryButtonText}>
                {link ? "Create a new link" : "Create link"}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {/* ── Invitation status ───────────────────────────────────────── */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Invitations</Text>
          {invitationsLoading ? (
            <ActivityIndicator size="small" color={COLORS.primary} />
          ) : invitationsError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {invitationsError}
            </Text>
          ) : invitations.length === 0 ? (
            <Text style={styles.hint}>No invitations sent yet.</Text>
          ) : (
            invitations.map((invitation) => (
              <View key={invitation.id} style={styles.invitationRow}>
                <View style={styles.userText}>
                  <Text style={styles.userName} numberOfLines={1}>
                    {inviteeLabel(invitation, knownUsers)}
                  </Text>
                  <Text style={styles.userHandle}>
                    {formatInvitationExpiry(invitation.expires_at)}
                  </Text>
                </View>
                <InvitationStatusChip status={invitation.status} />
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  iconButton: { padding: 6, width: 34 },
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    gap: 12,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#111827" },
  methodRow: { flexDirection: "row", gap: 8 },
  methodChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#F3F4F6",
  },
  methodChipOn: { backgroundColor: COLORS.primary },
  methodChipText: { fontSize: 13, fontWeight: "600", color: "#374151" },
  methodChipTextOn: { color: COLORS.white },
  searchRow: { flexDirection: "row", gap: 8 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#111827",
  },
  searchButton: {
    width: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },
  hint: { fontSize: 13, color: "#6B7280" },
  errorText: { fontSize: 13, color: "#B42318" },
  notice: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#FEF3C7",
  },
  noticeText: { flex: 1, fontSize: 13, color: "#92400E" },
  userBlock: { gap: 6 },
  userRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  userText: { flex: 1 },
  userName: { fontSize: 15, fontWeight: "600", color: "#111827" },
  userHandle: { fontSize: 13, color: "#6B7280" },
  inviteButton: {
    minWidth: 72,
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  inviteButtonText: { color: COLORS.white, fontWeight: "600" },
  linkText: { fontSize: 13, color: "#111827" },
  linkActions: { flexDirection: "row", gap: 10 },
  secondaryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  secondaryButtonText: { color: COLORS.primary, fontWeight: "600" },
  primaryButton: {
    alignItems: "center",
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },
  primaryButtonText: { color: COLORS.white, fontWeight: "700" },
  invitationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
});
