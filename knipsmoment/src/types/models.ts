import type { Timestamp } from "firebase/firestore";

/* ============================================================
   Datenmodell
   ============================================================ */

export type CaptureMode = "finder" | "upload" | "both";
export type GalleryVisibility = "immediate" | "after_approval";
export type PhotoStatus = "pending" | "approved" | "rejected";
/** Stil-Variante des Gäste-Screens (§4.2): A Sucher · B Polaroid · C Filmstreifen */
export type GuestTheme = "finder" | "polaroid" | "filmstrip";

export const PHOTO_LIMIT_MIN = 3;
export const PHOTO_LIMIT_MAX = 15;
export const PHOTO_LIMIT_DEFAULT = 10;

/** Firestore: events/{eventId} */
export interface WeddingEvent {
  coupleNames: string;
  date: Timestamp;
  location: string;
  photoLimit: number;
  captureMode: CaptureMode;
  galleryVisible: GalleryVisibility;
  theme?: GuestTheme;
  challenges?: string[];
  slug: string;
  createdAt: Timestamp;
  adminUid: string;
}

/** Firestore: events/{eventId}/photos/{photoId} */
export interface Photo {
  url: string;
  storagePath: string;
  status: PhotoStatus;
  guestName?: string;
  challenge?: string;
  guestSessionId: string;
  createdAt: Timestamp;
  width: number;
  height: number;
}

/** Gäste-Session-State */
export interface GuestSession {
  guestSessionId: string;
  takenCount: number;
  screen: GuestScreen;
}

export type GuestScreen = "welcome" | "cam" | "done";
