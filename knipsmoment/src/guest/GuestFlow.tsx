import { useEffect, useRef, useState } from "react";
import { getGuestSessionId, useGuestSession } from "./useGuestSession";
import { useUploadQueue } from "./useUploadQueue";
import { useChallenges } from "./useChallenges";
import { WelcomeScreen } from "./WelcomeScreen";
import { CameraScreen } from "./CameraScreen";
import { PolaroidScreen } from "./PolaroidScreen";
import { FilmstripScreen } from "./FilmstripScreen";
import { DoneScreen } from "./DoneScreen";
import type { CaptureMode, GuestTheme } from "../types/models";
import "./guest.css";

export interface GuestEventConfig {
  id: string;
  coupleNames: string;
  dateLabel: string;
  photoLimit: number;
  captureMode: CaptureMode;
  theme: GuestTheme;
  challenges: string[];
}

/**
 * Gäste-Flow als State-Machine: welcome → cam → done.
 * done → Reset → welcome (nächster Gast am selben Gerät).
 */
export function GuestFlow({ event }: { event: GuestEventConfig }) {
  const { takenCount, setTakenCount, screen, setScreen } = useGuestSession(
    event.id,
    event.photoLimit,
  );
  const guestSessionId = getGuestSessionId();
  // Uploads laufen auch nach einem Reset weiter.
  const { enqueue, retryFailed, summary } = useUploadQueue(
    event.id,
    guestSessionId,
  );

  // Optionaler Gastname
  const [guestName, setGuestName] = useState(
    () => localStorage.getItem("km:guestName") ?? "",
  );
  useEffect(() => {
    localStorage.setItem("km:guestName", guestName);
  }, [guestName]);

  // Foto-Aufgaben: 1–2 zufällig pro Gast, stabil pro Session
  const challenges = useChallenges(event.id, event.challenges);

  // Object-URLs der in dieser Sitzung geknipsten Bilder;
  const shotsRef = useRef<string[]>([]);
  // Aufgabe des zuletzt geknipsten Bildes (fürs Polaroid)
  const [lastShotChallenge, setLastShotChallenge] = useState<string>();
  const remaining = event.photoLimit - takenCount;

  useEffect(() => {
    if (screen === "cam" && remaining <= 0) {
      const t = setTimeout(() => setScreen("done"), 900);
      return () => clearTimeout(t);
    }
  }, [screen, remaining, setScreen]);

  function handlePhoto(file: File) {
    if (remaining <= 0) return;
    shotsRef.current = [...shotsRef.current, URL.createObjectURL(file)];
    setTakenCount(takenCount + 1);
    enqueue(file, guestName, challenges.current);
    setLastShotChallenge(challenges.current);
    // Aufgabe gilt mit diesem Foto als erledigt → nicht mehr einblenden
    if (challenges.current) challenges.markDone(challenges.current);
  }

  function handleReset() {
    for (const url of shotsRef.current) URL.revokeObjectURL(url);
    shotsRef.current = [];
    setLastShotChallenge(undefined);
    setTakenCount(0);
    challenges.reroll(); // nächster Gast → neue Zufallsaufgaben
    setScreen("welcome");
  }

  const variantProps = {
    limit: event.photoLimit,
    taken: takenCount,
    dateLabel: event.dateLabel,
    captureMode: event.captureMode,
    shots: shotsRef.current,
    upload: summary,
    challenge: challenges.current,
    challengeCount: challenges.open.length,
    onNextChallenge: challenges.next,
    onPhoto: handlePhoto,
    onRetryUpload: retryFailed,
  };

  return (
    <div className="guest-app" data-screen={screen} data-theme={event.theme}>
      <div className={`screen ${screen === "welcome" ? "active" : ""}`}>
        <WelcomeScreen
          event={event}
          guestName={guestName}
          onGuestName={setGuestName}
          onStart={() => setScreen("cam")}
        />
      </div>
      <div
        className={`screen cam ${event.theme} ${screen === "cam" ? "active" : ""}`}
      >
        {event.theme === "polaroid" ? (
          <PolaroidScreen
            {...variantProps}
            lastShotChallenge={lastShotChallenge}
          />
        ) : event.theme === "filmstrip" ? (
          <FilmstripScreen {...variantProps} />
        ) : (
          <CameraScreen active={screen === "cam"} {...variantProps} />
        )}
      </div>
      <div className={`screen ${screen === "done" ? "active" : ""}`}>
        <DoneScreen
          coupleNames={event.coupleNames}
          taken={takenCount}
          shots={shotsRef.current}
          upload={summary}
          onRetryUpload={retryFailed}
          onReset={handleReset}
        />
      </div>
    </div>
  );
}
