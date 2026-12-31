export type TabId = 'live' | 'feed' | 'messages' | 'wallet' | 'profile';

export type StreamOrientation = '9:16' | '16:9';

export type DmPrivacy = 'everyone' | 'friends' | 'off';

export interface UserDoc {
  uid: string;
  email: string;
  phoneNumber?: string;
  displayName: string;
  username: string;
  bio: string;
  photoUrl: string;
  bannerUrl?: string;
  location?: string;
  websiteUrl?: string;
  createdAtMs?: number;
  paidLive: boolean;
  liveAccessEnabled: boolean;
  suspended: boolean;
  suspendedUntil?: number | null;
  suspendReason?: string;
  isPrivate?: boolean;
  likedPostsPublic?: boolean;
  followingListPublic?: boolean;
  allowDmsFrom?: DmPrivacy;
  allowCommentsByDefault?: boolean;
  termsAccepted: boolean;
  termsVersion?: string;
  termsAcceptedAt?: unknown;
  freeLiveDate: string;
  freeLiveSecondsUsed: number;
  followersCount: number;
  followingCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicProfile {
  uid: string;
  displayName: string;
  username: string;
  usernameLower: string;
  bio: string;
  photoUrl: string;
  bannerUrl?: string;
  location?: string;
  websiteUrl?: string;
  createdAtMs?: number;
  paidLive: boolean;
  liveNow: boolean;
  publicVisible: boolean;
  suspended?: boolean;
  isPrivate?: boolean;
  likedPostsPublic?: boolean;
  followingListPublic?: boolean;
  allowDmsFrom?: DmPrivacy;
  followersCount: number;
  followingCount: number;
  updatedAt?: unknown;
}

export interface StreamDoc {
  id: string;
  hostUid: string;
  hostName: string;
  hostUsername: string;
  hostPhotoUrl: string;
  hostPaidLive: boolean;
  title: string;
  category: string;
  orientation: StreamOrientation;
  status: 'live' | 'ended' | 'flagged';
  pinnedNotice: string;
  chatEnabled?: boolean;
  allowGuestRequests?: boolean;
  viewerCount: number;
  likesCount: number;
  guestCount: number;
  createdAtMs: number;
  createdAt?: unknown;
  endedAt?: unknown;
  updatedAt?: unknown;
}

export interface StreamMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderUsername: string;
  senderPhotoUrl?: string;
  senderPaidLive: boolean;
  text: string;
  kind?: 'chat' | 'system' | 'gift' | 'join' | 'like';
  giftId?: string;
  giftName?: string;
  giftEmoji?: string;
  giftCount?: number;
  giftPriceNpr?: number;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface StreamViewer {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  paidLive: boolean;
  lastSeenMs: number;
}

export interface GiftSendResult {
  giftTxId: string;
  quantity: number;
  totalPriceNpr: number;
  totalCommissionNpr: number;
  totalNetEarningNpr: number;
  senderBalanceAfterNpr: number;
}

export interface GuestRequest {
  id: string;
  streamId: string;
  hostUid: string;
  requesterUid: string;
  requesterName: string;
  requesterUsername: string;
  requesterPhotoUrl: string;
  status: 'pending' | 'invited' | 'accepted' | 'declined' | 'left';
  camEnabled: boolean;
  micEnabled: boolean;
  createdAtMs: number;
  updatedAt?: unknown;
}

export interface FeedPost {
  id: string;
  authorUid: string;
  authorName: string;
  authorUsername: string;
  authorPhotoUrl: string;
  authorPaidLive: boolean;
  caption: string;
  mediaType: 'none' | 'image' | 'audio';
  mediaUrl: string;
  audioDurationSec?: number;
  commentsDisabled?: boolean;
  pinnedCommentId?: string | null;
  likesCount: number;
  likedBy: string[];
  commentsCount: number;
  createdAtMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PostComment {
  id: string;
  postId: string;
  authorUid: string;
  authorName: string;
  authorUsername: string;
  authorPhotoUrl: string;
  authorPaidLive: boolean;
  text: string;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface WalletDoc {
  uid: string;
  availableBalanceNpr: number;
  creatorEarningsNpr: number;
  totalDepositedNpr?: number;
  totalWithdrawnNpr?: number;
  totalGiftsSentNpr?: number;
  totalGiftsEarnedNpr?: number;
  updatedAt?: unknown;
}

export interface WalletTransaction {
  id: string;
  uid: string;
  type: 'deposit' | 'gift_sent' | 'gift_earned' | 'withdrawal' | 'admin_adjust' | 'activation_fee';
  amountNpr: number;
  balanceAfterNpr?: number;
  description: string;
  referenceId?: string;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface DepositRequest {
  id: string;
  uid: string;
  userName: string;
  userUsername: string;
  amountNpr: number;
  senderEsewa: string;
  transactionId: string;
  screenshotUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  reviewedBy?: string;
  createdAtMs: number;
  createdAt?: unknown;
  reviewedAt?: unknown;
}

export interface ActivationRequest {
  id: string;
  uid: string;
  userName: string;
  userUsername: string;
  feeNpr: number;
  senderEsewa: string;
  transactionId: string;
  govIdType: string;
  idFrontUrl: string;
  idBackUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  reviewedBy?: string;
  createdAtMs: number;
  createdAt?: unknown;
  reviewedAt?: unknown;
}

export interface WithdrawalRequest {
  id: string;
  uid: string;
  userName: string;
  userUsername: string;
  amountNpr: number;
  recipientEsewa: string;
  accountName: string;
  note: string;
  paymentRef?: string;
  status: 'pending' | 'approved' | 'paid' | 'rejected';
  rejectionReason?: string;
  reviewedBy?: string;
  createdAtMs: number;
  createdAt?: unknown;
  reviewedAt?: unknown;
}

export interface CreatorEarning {
  id: string;
  creatorUid: string;
  senderUid: string;
  senderName: string;
  streamId: string;
  giftId: string;
  giftName: string;
  giftEmoji: string;
  grossNpr: number;
  commissionNpr: number;
  netEarningNpr: number;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface GiftTransaction {
  id: string;
  streamId: string;
  senderUid: string;
  senderName: string;
  receiverUid: string;
  receiverName: string;
  giftId: string;
  giftName: string;
  giftEmoji: string;
  priceNpr: number;
  commissionNpr: number;
  creatorNetNpr: number;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface GiftConfig {
  id: string;
  name: string;
  emoji: string;
  priceNpr: number;
  commissionNpr: number;
  creatorNetNpr: number;
  enabled: boolean;
  sortOrder: number;
}

export interface PlatformConfig {
  minWithdrawalNpr: number;
  processingFeePercent: number;
  paidLiveFeeNpr: number;
  freeDailyLimitSeconds: number;
  updatedAt?: unknown;
}

export interface AdminFinancialLog {
  id: string;
  adminEmail: string;
  action: string;
  targetUid?: string;
  targetId?: string;
  amountNpr?: number;
  summary: string;
  createdAtMs: number;
  createdAt?: unknown;
}

export interface HostEarningsNotification {
  id: string;
  giftId: string;
  giftName: string;
  giftEmoji: string;
  netEarningNpr: number;
  senderName?: string;
  createdAtMs: number;
}

export type ModerationSurface = 'post' | 'comment' | 'live_comment' | 'message' | 'profile' | 'stream';

export type ModerationPenalty = 'warning' | 'suspend_10d' | 'suspend_perm' | 'suspend_account';

export interface StrikeRecord {
  id: string;
  surface: ModerationSurface;
  penalty: ModerationPenalty;
  strikeNumber: number;
  createdAtMs: number;
}

export interface ModerationState {
  uid: string;
  totalStrikes: number;
  postSuspendedUntilMs: number;
  postPermanentlySuspended: boolean;
  commentSuspendedUntilMs: number;
  commentPermanentlySuspended: boolean;
  messageSuspendedUntilMs: number;
  messagePermanentlySuspended: boolean;
  accountSuspended: boolean;
  lastSurface?: ModerationSurface;
  lastPenalty?: ModerationPenalty;
  history: StrikeRecord[];
  updatedAtMs: number;
}

export interface ModerationAlertPayload {
  surface: ModerationSurface;
  penalty: ModerationPenalty;
  strikeNumber: number;
  suspendedUntilMs?: number;
  matchedCategory?: string;
}

export interface ChatWallpaper {
  type: 'preset' | 'image';
  value: string;
}

export interface PinnedChatMessage {
  id: string;
  text: string;
  senderUid: string;
  pinnedByUid: string;
  pinnedAtMs: number;
}

export interface ReplyPreview {
  id: string;
  senderUid: string;
  text: string;
}

export type DisappearingMode = 'off' | '24h' | '7d';

export interface ConversationDoc {
  id: string;
  participants: string[];
  lastMessageText: string;
  lastMessageSenderUid: string;
  lastMessageAtMs: number;
  lastReadAtMs: Record<string, number>;
  typingAtMs: Record<string, number>;
  nicknames: Record<string, string>;
  mutedBy?: Record<string, boolean>;
  clearedAtMs?: Record<string, number>;
  disappearingMode?: DisappearingMode;
  pinnedMessage?: PinnedChatMessage | null;
  wallpaper: ChatWallpaper;
  updatedAtMs: number;
}

export interface DirectMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  text: string;
  kind: 'text' | 'system';
  unsent?: boolean;
  replyTo?: ReplyPreview | null;
  clientSeq: number;
  createdAtMs: number;
  reactions: Record<string, string>;
}

export interface UserPresence {
  uid: string;
  online: boolean;
  lastActiveAtMs: number;
}

export type NotificationType = 'follow' | 'like' | 'comment';

export interface AppNotification {
  id: string;
  recipientUid: string;
  actorUid: string;
  actorName: string;
  actorUsername: string;
  actorPhotoUrl: string;
  actorPaidLive: boolean;
  type: NotificationType;
  postId?: string;
  postImageUrl?: string;
  commentText?: string;
  read: boolean;
  createdAtMs: number;
}
