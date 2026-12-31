import {
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import { auth } from './firebase';

export type MediaMode = 'idle' | 'connecting' | 'reconnecting' | 'relay' | 'local-preview';

export interface MediaSessionCallbacks {
  onModeChange: (mode: MediaMode) => void;
  onLocalVideoTrack: (stream: MediaStream | null) => void;
  onRemoteTrack: (participantId: string, kind: 'video' | 'audio', track: RemoteTrack | null) => void;
  onError?: (message: string) => void;
}

const TOKEN_ENDPOINT =
  (import.meta.env.VITE_LIVEKIT_TOKEN_ENDPOINT as string | undefined)?.trim() || '/api/livekit/token';

function getApiBase(): string {
  if (TOKEN_ENDPOINT.endsWith('/token')) {
    return TOKEN_ENDPOINT.slice(0, -'/token'.length);
  }
  return '/api/livekit';
}

export async function removeParticipantFromLiveRoom(roomName: string, targetUid: string): Promise<void> {
  if (!roomName || !targetUid || roomName.startsWith('local-')) return;
  const user = auth.currentUser;
  if (!user) return;
  const idToken = await user.getIdToken();
  await fetch(`${getApiBase()}/participants/remove`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ roomName, targetUid }),
  });
}

export async function endLiveKitRoom(roomName: string): Promise<void> {
  if (!roomName || roomName.startsWith('local-')) return;
  const user = auth.currentUser;
  if (!user) return;
  const idToken = await user.getIdToken();
  await fetch(`${getApiBase()}/rooms/${encodeURIComponent(roomName)}/end`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
}

export class LiveMediaController {
  private room: Room | null = null;
  private localFallbackStream: MediaStream | null = null;
  private facingMode: 'user' | 'environment' = 'user';
  private camEnabled = true;
  private micEnabled = true;
  private isPublisher = false;
  private callbacks: MediaSessionCallbacks;

  // Guard against overlapping connect()/disconnect() calls racing on the same identity
  private connectEpoch = 0;
  private abortController: AbortController | null = null;
  private activeRoomKey: string | null = null;
  private intentionalDisconnect = false;

  constructor(callbacks: MediaSessionCallbacks) {
    this.callbacks = callbacks;
  }

  getFacingMode(): 'user' | 'environment' {
    return this.facingMode;
  }

  async connect(params: {
    roomName: string;
    identity: string;
    displayName: string;
    isHost: boolean;
    isGuest: boolean;
  }): Promise<void> {
    const isPublisher = params.isHost || params.isGuest;
    const roomKey = `${params.roomName}::${params.identity}::${isPublisher ? 'pub' : 'sub'}`;

    // Skip tearing down and reconnecting if already active for the exact same room/role
    if (this.activeRoomKey === roomKey && (this.room || this.localFallbackStream)) {
      return;
    }

    const epoch = ++this.connectEpoch;
    this.intentionalDisconnect = false;
    this.activeRoomKey = roomKey;
    this.isPublisher = isPublisher;
    this.camEnabled = true;
    this.micEnabled = true;

    // Abort any previous in-flight token request and close previous room before opening a new one
    this.abortPendingFetch();
    await this.teardownRoomAndMedia();
    if (epoch !== this.connectEpoch) return;

    this.callbacks.onModeChange('connecting');

    // Local-only fallback studio rooms bypass remote relay connection entirely
    if (params.roomName.startsWith('local-')) {
      if (this.isPublisher) {
        await this.startLocalPreview(epoch);
      } else {
        this.activeRoomKey = null;
        this.callbacks.onModeChange('idle');
      }
      return;
    }

    const abortCtrl = new AbortController();
    this.abortController = abortCtrl;

    let room: Room | null = null;
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Please sign in first.');
      const idToken = await user.getIdToken();
      if (epoch !== this.connectEpoch) return;

      const resp = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(params),
        signal: abortCtrl.signal,
      });

      if (epoch !== this.connectEpoch) return;

      if (!resp.ok) {
        if (this.isPublisher) {
          await this.startLocalPreview(epoch);
          return;
        }
        this.activeRoomKey = null;
        this.callbacks.onModeChange('idle');
        return;
      }

      const data = (await resp.json()) as { token?: string; url?: string };
      if (epoch !== this.connectEpoch) return;

      if (!data.token || !data.url) {
        if (this.isPublisher) {
          await this.startLocalPreview(epoch);
          return;
        }
        this.activeRoomKey = null;
        this.callbacks.onModeChange('idle');
        return;
      }

      room = new Room({
        adaptiveStream: true,
        dynacast: true,
      });

      const currentRoom = room;

      const syncRemoteTracks = (targetRoom: Room) => {
        targetRoom.remoteParticipants.forEach((participant) => {
          participant.trackPublications.forEach((pub) => {
            if (!pub.isSubscribed || !pub.track) return;
            if (pub.track.kind === Track.Kind.Video && pub.source !== Track.Source.ScreenShare) {
              this.callbacks.onRemoteTrack(participant.identity, 'video', pub.track);
            } else if (pub.track.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio) {
              this.callbacks.onRemoteTrack(participant.identity, 'audio', pub.track);
            }
          });
        });
      };

      currentRoom.on(
        RoomEvent.TrackSubscribed,
        (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (this.room !== currentRoom) return;
          if (track.kind === Track.Kind.Video && pub.source !== Track.Source.ScreenShare) {
            this.callbacks.onRemoteTrack(participant.identity, 'video', track);
          } else if (track.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio) {
            this.callbacks.onRemoteTrack(participant.identity, 'audio', track);
          }
        }
      );

      currentRoom.on(
        RoomEvent.TrackUnsubscribed,
        (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (this.room !== currentRoom) return;
          if (track.kind === Track.Kind.Video && pub.source !== Track.Source.ScreenShare) {
            this.callbacks.onRemoteTrack(participant.identity, 'video', null);
          } else if (track.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio) {
            this.callbacks.onRemoteTrack(participant.identity, 'audio', null);
          }
        }
      );

      currentRoom.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
        if (this.room !== currentRoom) return;
        this.callbacks.onRemoteTrack(participant.identity, 'video', null);
        this.callbacks.onRemoteTrack(participant.identity, 'audio', null);
      });

      currentRoom.on(RoomEvent.Reconnecting, () => {
        if (this.room !== currentRoom || this.intentionalDisconnect) return;
        this.callbacks.onModeChange('reconnecting');
      });

      currentRoom.on(RoomEvent.Reconnected, () => {
        if (this.room !== currentRoom || this.intentionalDisconnect) return;
        syncRemoteTracks(currentRoom);
        if (this.isPublisher) {
          this.emitLocalRoomVideoStream(currentRoom);
        }
        this.callbacks.onModeChange('relay');
      });

      currentRoom.on(RoomEvent.Disconnected, () => {
        if (this.room !== currentRoom) return;
        this.room = null;
        if (this.intentionalDisconnect || epoch !== this.connectEpoch) return;
        this.activeRoomKey = null;
        if (this.isPublisher) {
          void this.startLocalPreview(this.connectEpoch);
        } else {
          this.callbacks.onModeChange('idle');
        }
      });

      await currentRoom.connect(data.url, data.token, { autoSubscribe: true });

      if (epoch !== this.connectEpoch) {
        await currentRoom.disconnect().catch(() => {});
        return;
      }

      this.room = currentRoom;

      // Publish local tracks for host or accepted co-host
      if (this.isPublisher) {
        await currentRoom.localParticipant.setCameraEnabled(true, {
          facingMode: this.facingMode,
        });
        if (epoch !== this.connectEpoch) return;
        await currentRoom.localParticipant.setMicrophoneEnabled(true);
        if (epoch !== this.connectEpoch) return;
        this.emitLocalRoomVideoStream(currentRoom);
      }

      // Attach any already-subscribed remote tracks
      syncRemoteTracks(currentRoom);

      this.callbacks.onModeChange('relay');
    } catch {
      if (room && this.room !== room) {
        await room.disconnect().catch(() => {});
      }
      if (epoch !== this.connectEpoch) return;
      if (this.isPublisher) {
        await this.startLocalPreview(epoch);
      } else {
        this.activeRoomKey = null;
        this.callbacks.onModeChange('idle');
      }
    } finally {
      if (this.abortController === abortCtrl) {
        this.abortController = null;
      }
    }
  }

  private emitLocalRoomVideoStream(room: Room): void {
    const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const track = camPub?.videoTrack as LocalVideoTrack | undefined;
    if (track?.mediaStreamTrack) {
      this.callbacks.onLocalVideoTrack(new MediaStream([track.mediaStreamTrack]));
    } else {
      this.callbacks.onLocalVideoTrack(null);
    }
  }

  private async startLocalPreview(epoch: number): Promise<void> {
    this.stopFallbackStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facingMode },
        audio: true,
      });
      if (epoch !== this.connectEpoch) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.localFallbackStream = stream;
      stream.getVideoTracks().forEach((t) => (t.enabled = this.camEnabled));
      stream.getAudioTracks().forEach((t) => (t.enabled = this.micEnabled));
      this.callbacks.onLocalVideoTrack(stream);
      this.callbacks.onModeChange('local-preview');
    } catch {
      if (epoch !== this.connectEpoch) return;
      this.callbacks.onLocalVideoTrack(null);
      this.callbacks.onModeChange('local-preview');
      this.callbacks.onError?.('Camera or microphone permission was denied.');
    }
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    this.camEnabled = enabled;
    if (this.room) {
      try {
        await this.room.localParticipant.setCameraEnabled(enabled, {
          facingMode: this.facingMode,
        });
        this.emitLocalRoomVideoStream(this.room);
      } catch {
        this.callbacks.onError?.('Could not toggle camera.');
      }
      return;
    }
    if (this.localFallbackStream) {
      this.localFallbackStream.getVideoTracks().forEach((t) => (t.enabled = enabled));
    }
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    this.micEnabled = enabled;
    if (this.room) {
      try {
        await this.room.localParticipant.setMicrophoneEnabled(enabled);
      } catch {
        this.callbacks.onError?.('Could not toggle microphone.');
      }
      return;
    }
    if (this.localFallbackStream) {
      this.localFallbackStream.getAudioTracks().forEach((t) => (t.enabled = enabled));
    }
  }

  async flipCamera(): Promise<'user' | 'environment'> {
    const next = this.facingMode === 'user' ? 'environment' : 'user';
    this.facingMode = next;
    if (this.room) {
      try {
        const camPub = this.room.localParticipant.getTrackPublication(Track.Source.Camera);
        const videoTrack = camPub?.videoTrack as LocalVideoTrack | undefined;
        if (videoTrack) {
          await videoTrack.restartTrack({ facingMode: next });
          this.emitLocalRoomVideoStream(this.room);
        } else if (this.camEnabled) {
          await this.room.localParticipant.setCameraEnabled(true, { facingMode: next });
          this.emitLocalRoomVideoStream(this.room);
        }
      } catch {
        this.callbacks.onError?.('Could not switch camera on this device.');
      }
      return next;
    }
    if (this.localFallbackStream) {
      await this.startLocalPreview(this.connectEpoch);
    }
    return next;
  }

  private abortPendingFetch(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private stopFallbackStream(): void {
    if (this.localFallbackStream) {
      this.localFallbackStream.getTracks().forEach((t) => t.stop());
      this.localFallbackStream = null;
    }
  }

  private async teardownRoomAndMedia(): Promise<void> {
    this.stopFallbackStream();
    if (this.room) {
      const r = this.room;
      this.room = null;
      try {
        await r.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
  }

  async disconnect(): Promise<void> {
    this.connectEpoch += 1;
    this.intentionalDisconnect = true;
    this.activeRoomKey = null;
    this.abortPendingFetch();
    await this.teardownRoomAndMedia();
    this.callbacks.onLocalVideoTrack(null);
    this.callbacks.onModeChange('idle');
  }
}
