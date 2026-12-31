import type { BlockState } from './messaging';
import type { PublicProfile } from './types';

export function isMutualFriend(
  followingIds: Set<string>,
  followerIds: Set<string>,
  targetUid: string
): boolean {
  return followingIds.has(targetUid) && followerIds.has(targetUid);
}

/**
 * Returns true if the target user blocked the current user (so target appears as "TapCast User").
 */
export function isBlockedByTarget(blockState: BlockState | undefined, targetUid: string): boolean {
  return Boolean(blockState?.blockedMe.has(targetUid));
}

/**
 * Returns true if either party blocked the other.
 */
export function isEitherBlocked(blockState: BlockState | undefined, targetUid: string): boolean {
  return Boolean(blockState?.blockedMe.has(targetUid) || blockState?.blockedByMe.has(targetUid));
}

/**
 * Returns true if the current user is allowed to see posts created by targetUid.
 * - Owner can always see their own posts.
 * - If either user blocked the other -> hidden.
 * - If target account is private -> only mutual friends can see their posts.
 */
export function canViewUserPosts(params: {
  myUid: string;
  targetUid: string;
  profile?: PublicProfile;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
}): boolean {
  const { myUid, targetUid, profile, followingIds, followerIds, blockState } = params;
  if (!targetUid) return false;
  if (targetUid === myUid) return true;
  if (isEitherBlocked(blockState, targetUid)) return false;
  if (profile?.isPrivate && !isMutualFriend(followingIds, followerIds, targetUid)) {
    return false;
  }
  return true;
}

/**
 * Returns true if the current user is allowed to send a DM to targetUid.
 */
export function canMessageUser(params: {
  myUid: string;
  targetUid: string;
  profile?: PublicProfile;
  followingIds: Set<string>;
  followerIds: Set<string>;
  blockState?: BlockState;
}): { allowed: boolean; reason: string } {
  const { myUid, targetUid, profile, followingIds, followerIds, blockState } = params;
  if (!targetUid || targetUid === myUid) return { allowed: false, reason: 'Unavailable' };
  if (profile?.suspended) return { allowed: false, reason: 'This account is suspended.' };
  if (blockState?.blockedMe.has(targetUid)) {
    return { allowed: false, reason: 'You cannot message this user.' };
  }
  if (blockState?.blockedByMe.has(targetUid)) {
    return { allowed: false, reason: 'Unblock this user to send messages.' };
  }
  if (profile?.allowDmsFrom === 'off') {
    return { allowed: false, reason: 'This user has turned off direct messages.' };
  }
  if (
    profile?.allowDmsFrom === 'friends' &&
    !isMutualFriend(followingIds, followerIds, targetUid)
  ) {
    return { allowed: false, reason: 'Only friends (mutual followers) can message this user.' };
  }
  return { allowed: true, reason: '' };
}
