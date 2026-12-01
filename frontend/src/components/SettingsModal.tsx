import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, ShieldCheck, Trash2, UserCheck, Eye, Shield, Volume2, VolumeX } from 'lucide-react';
import { User } from '../types';
import { api } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { getUserPreferences, saveUserPreferences } from '../utils/cookies';
import {
  resolveUserSoundPrefs,
  soundSystem,
} from '../audio/soundSystem';
import { Avatar, AvatarCropper, AvatarCropperHandle, Badge, Button, Modal } from './ui';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  onUserUpdated: (updatedUser: User) => void;
}

function renderRoleBadge(role: User['role']) {
  if (role === 'admin') {
    return (
      <Badge variant="accent" pill>
        <Shield className="w-2.5 h-2.5" strokeWidth={2.2} />
        Administrateur
      </Badge>
    );
  }
  if (role === 'write') {
    return (
      <Badge variant="accent" pill>
        <UserCheck className="w-2.5 h-2.5" strokeWidth={2.2} />
        Écriture
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" pill>
      <Eye className="w-2.5 h-2.5" strokeWidth={2.2} />
      Lecture seule
    </Badge>
  );
}

/**
 * Modale « Paramètres du compte » accessible à chaque associé pour importer,
 * zoomer, recadrer et enregistrer un avatar ultra-léger.
 */
export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onUserUpdated,
}) => {
  const { showSuccessToast, showErrorToast } = useToast();
  const cropperRef = useRef<AvatarCropperHandle>(null);

  const [hasSelectedImage, setHasSelectedImage] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initialSound = resolveUserSoundPrefs(currentUser, getUserPreferences(currentUser.id));
  const [soundEnabled, setSoundEnabled] = useState<boolean>(initialSound.enabled);
  const [soundVolume, setSoundVolume] = useState<number>(initialSound.volume);
  const volumeSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const resolved = resolveUserSoundPrefs(currentUser, getUserPreferences(currentUser.id));
    setSoundEnabled(resolved.enabled);
    setSoundVolume(resolved.volume);
    soundSystem.configure(resolved);
  }, [isOpen, currentUser]);

  useEffect(() => {
    return () => {
      if (volumeSyncTimerRef.current !== null) {
        window.clearTimeout(volumeSyncTimerRef.current);
      }
    };
  }, []);

  const syncPreferencesToServer = (payload: { sound_enabled?: boolean; sound_volume?: number }) => {
    api
      .updateMyPreferences(payload)
      .then((res) => {
        if (res.success && res.user) {
          onUserUpdated(res.user);
        }
      })
      .catch(() => {
        // Fallback localStorage déjà appliqué
      });
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundSystem.configure({ enabled: next, volume: soundVolume });
    saveUserPreferences(currentUser.id, { soundEnabled: next });
    if (next) {
      soundSystem.playPreviewSample();
    }
    syncPreferencesToServer({ sound_enabled: next });
  };

  const handleVolumeChange = (nextPct: number) => {
    const nextVol = Math.max(0.05, Math.min(0.6, Math.round(((nextPct / 100) * 0.6) * 100) / 100));
    setSoundVolume(nextVol);
    soundSystem.configure({ enabled: soundEnabled, volume: nextVol });
    saveUserPreferences(currentUser.id, { soundVolume: nextVol });
    if (volumeSyncTimerRef.current !== null) {
      window.clearTimeout(volumeSyncTimerRef.current);
    }
    volumeSyncTimerRef.current = window.setTimeout(() => {
      volumeSyncTimerRef.current = null;
      syncPreferencesToServer({ sound_volume: nextVol });
    }, 350);
  };

  const isBusy = isSaving || isDeleting;

  const handleSaveAvatar = async () => {
    if (!cropperRef.current || !hasSelectedImage || isBusy) return;
    setError(null);
    setIsSaving(true);

    try {
      const croppedBlob = await cropperRef.current.exportBlob();
      const ext = croppedBlob.type === 'image/png' ? 'png' : croppedBlob.type === 'image/jpeg' ? 'jpg' : 'webp';
      const res = await api.uploadMyAvatar(croppedBlob, `avatar.${ext}`);
      if (res.success && res.user) {
        onUserUpdated(res.user);
        showSuccessToast(res.message || 'Avatar mis à jour.');
        onClose();
      }
    } catch (err: any) {
      const msg = err?.message || 'Impossible d\'enregistrer l\'avatar.';
      setError(msg);
      showErrorToast(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteAvatar = async () => {
    if (!currentUser.avatar_url || isBusy) return;
    setError(null);
    setIsDeleting(true);

    try {
      const res = await api.deleteMyAvatar();
      if (res.success && res.user) {
        onUserUpdated(res.user);
        showSuccessToast(res.message || 'Photo de profil supprimée.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Impossible de supprimer la photo.';
      setError(msg);
      showErrorToast(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isBusy) onClose();
      }}
      canClose={!isBusy}
      title="Paramètres du compte"
      subtitle="Personnalisez votre avatar affiché sur le tableau"
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isBusy}>
            Fermer
          </Button>
          <Button
            variant="primary"
            onClick={handleSaveAvatar}
            isLoading={isSaving}
            disabled={!hasSelectedImage || isBusy}
            leftIcon={<Check className="w-4 h-4" strokeWidth={2.2} />}
          >
            Valider l'avatar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Carte profil actuel */}
        <div className="cdh-surface-card rounded-cdh-xl p-3.5 border border-[var(--cdh-border-hairline)] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              initials={currentUser.initials}
              name={currentUser.name}
              color={currentUser.avatar_color || '#007AFF'}
              src={currentUser.avatar_url}
              size="xl"
            />
            <div className="min-w-0 space-y-1">
              <p className="text-[14px] font-semibold text-[var(--cdh-text-primary)] truncate leading-tight">
                {currentUser.name}
              </p>
              <p className="text-[11.5px] text-[var(--cdh-text-secondary)] truncate leading-tight">
                {currentUser.email}
              </p>
              <div>{renderRoleBadge(currentUser.role)}</div>
            </div>
          </div>

          {currentUser.avatar_url && (
            <Button
              variant="danger"
              size="sm"
              isLoading={isDeleting}
              disabled={isBusy}
              onClick={handleDeleteAvatar}
              leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={2} />}
            >
              Supprimer
            </Button>
          )}
        </div>

        {/* Préférences sonores (Sound System Soie & Eau Calme) */}
        <div className="cdh-surface-card rounded-cdh-xl p-3.5 border border-[var(--cdh-border-hairline)] space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  soundEnabled
                    ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)]'
                    : 'bg-[var(--cdh-surface-control)] text-[var(--cdh-text-tertiary)]'
                }`}
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4" strokeWidth={2} />
                ) : (
                  <VolumeX className="w-4 h-4" strokeWidth={2} />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[var(--cdh-text-primary)] leading-tight">
                  Sons de l&apos;interface
                </p>
                <p className="text-[11.5px] text-[var(--cdh-text-secondary)] leading-tight mt-0.5">
                  Retours discrets « Soie &amp; Eau Calme » sur tâches, questions et navigation
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={soundEnabled}
              aria-label={soundEnabled ? 'Couper les sons de l’interface' : 'Activer les sons de l’interface'}
              onClick={handleToggleSound}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
                soundEnabled ? 'bg-[var(--cdh-success)]' : 'bg-[var(--cdh-border-subtle)]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                  soundEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div
            className={`flex items-center justify-between gap-3 pt-2 border-t border-[var(--cdh-border-hairline)] transition-opacity ${
              soundEnabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
            }`}
          >
            <label
              htmlFor="cdh-sound-volume"
              className="text-[11.5px] font-medium text-[var(--cdh-text-secondary)] shrink-0"
            >
              Discrétion ({Math.round((soundVolume / 0.6) * 100)}%)
            </label>
            <input
              id="cdh-sound-volume"
              type="range"
              min={10}
              max={100}
              step={2}
              value={Math.round((soundVolume / 0.6) * 100)}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="w-full max-w-[160px] accent-[var(--cdh-accent)] cursor-pointer"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => soundSystem.playPreviewSample()}
              disabled={!soundEnabled}
            >
              Tester
            </Button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-cdh-lg bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)] text-[12px] font-medium flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}

        {/* Outil de sélection, zoom et rognage */}
        <AvatarCropper
          ref={cropperRef}
          onImageReadyChange={(ready) => {
            setHasSelectedImage(ready);
            if (ready) setError(null);
          }}
          onError={setError}
          disabled={isBusy}
        />

        <p className="flex items-center gap-1.5 text-[11px] text-[var(--cdh-text-tertiary)]">
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--cdh-success)] shrink-0" strokeWidth={2} />
          <span>
            L'image est recadrée, redimensionnée en 128 × 128 px WebP léger et nettoyée côté serveur.
          </span>
        </p>
      </div>
    </Modal>
  );
};
