import React, { useRef, useState } from 'react';
import { AlertCircle, Check, ShieldCheck, Trash2, UserCheck, Eye, Shield } from 'lucide-react';
import { User } from '../types';
import { api } from '../api/client';
import { useToast } from '../contexts/ToastContext';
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
