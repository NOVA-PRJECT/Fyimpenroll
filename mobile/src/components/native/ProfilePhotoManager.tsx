import React, { useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../common/Button';
import { ActionSheetModal, SheetOptionRow } from './ActionSheetModal';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface ProfilePhotoManagerProps {
  photoUrl?: string | null;
  displayName?: string | null;
  required?: boolean;
  onChanged: () => Promise<void> | void;
  onDone?: () => void;
}

/**
 * Native camera / photo-library avatar manager using a slide-up action sheet.
 * Distinct from the web file-dropzone modal.
 */
export const ProfilePhotoManager: React.FC<ProfilePhotoManagerProps> = ({
  photoUrl,
  displayName,
  required = false,
  onChanged,
  onDone,
}) => {
  const { colors, typography } = useTheme();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const uploadAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    const mimeType = (asset.mimeType || 'image/jpeg').toLowerCase();
    if (!ALLOWED_MIME.has(mimeType)) {
      setError('Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    if (asset.fileSize && asset.fileSize > MAX_BYTES) {
      setError('Photo must be 5 MB or smaller.');
      return;
    }
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const formData = new FormData();
    formData.append('photo', {
      uri: asset.uri,
      name: asset.fileName || `profile.${ext}`,
      type: mimeType,
    } as unknown as Blob);

    setBusy(true);
    setError('');
    try {
      await apiClient.postFormData(API_ENDPOINTS.STUDENT_PROFILE_PHOTO, formData);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload photo. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const pickFromSource = async (source: 'camera' | 'library') => {
    setSheetOpen(false);
    setError('');
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          setError('Camera permission is needed to take a profile photo.');
          return;
        }
        const result = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.85,
        });
        if (!result.canceled && result.assets[0]) await uploadAsset(result.assets[0]);
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          setError('Photo library permission is needed to select a photo.');
          return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.85,
        });
        if (!result.canceled && result.assets[0]) await uploadAsset(result.assets[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open image picker.');
    }
  };

  const confirmRemove = () => {
    setSheetOpen(false);
    Alert.alert('Remove photo', 'Remove your current profile photo?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          setError('');
          void apiClient
            .delete(API_ENDPOINTS.STUDENT_PROFILE_PHOTO)
            .then(() => onChanged())
            .catch(err => setError(err instanceof Error ? err.message : 'Could not remove photo.'))
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  const initials = (displayName || 'S')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(p => p[0]?.toUpperCase() || '')
    .join('') || 'S';

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => !busy && setSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Change profile photo"
        style={styles.avatarWrap}
      >
        {photoUrl ? (
          <Image source={{ uri: photoUrl }} style={[styles.avatar, { borderColor: colors.border }]} />
        ) : (
          <View style={[styles.avatar, styles.placeholder, { backgroundColor: colors.primaryDark }]}>
            <Text style={styles.initials}>{initials}</Text>
          </View>
        )}
        <View style={[styles.cameraBadge, { backgroundColor: colors.primary, borderColor: colors.background }]}>
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="camera" size={16} color="#FFFFFF" />
          )}
        </View>
      </Pressable>

      <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', marginTop: 14, lineHeight: 20 }]}>
        Clear front-facing photo (JPEG, PNG, or WebP · max 5 MB).
      </Text>

      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger, textAlign: 'center' }]}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button
          title={photoUrl ? 'Change photo' : 'Add photo'}
          loading={busy}
          onPress={() => setSheetOpen(true)}
        />
        {photoUrl && onDone ? (
          <Button
            title="Continue"
            variant="outline"
            onPress={onDone}
            disabled={busy}
            style={{ marginTop: 10 }}
          />
        ) : null}
        {!required && photoUrl ? (
          <Button
            title="Remove photo"
            variant="danger"
            disabled={busy}
            onPress={confirmRemove}
            style={{ marginTop: 10 }}
          />
        ) : null}
      </View>

      <ActionSheetModal
        visible={sheetOpen}
        title="Profile photo"
        subtitle="Take a new selfie or pick an existing portrait"
        onClose={() => setSheetOpen(false)}
      >
        <SheetOptionRow
          icon="camera-outline"
          title="Take a photo"
          subtitle="Use your device camera"
          onPress={() => { void pickFromSource('camera'); }}
        />
        <SheetOptionRow
          icon="images-outline"
          title="Choose from library"
          subtitle="Pick a JPEG, PNG, or WebP up to 5 MB"
          onPress={() => { void pickFromSource('library'); }}
        />
        {photoUrl && !required ? (
          <SheetOptionRow
            icon="trash-outline"
            title="Remove current photo"
            destructive
            onPress={confirmRemove}
          />
        ) : null}
      </ActionSheetModal>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    width: '100%',
    paddingVertical: 16,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatar: {
    width: 148,
    height: 148,
    borderRadius: 74,
    borderWidth: 2,
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: 'transparent',
  },
  initials: {
    color: '#FFFFFF',
    fontSize: 44,
    fontWeight: '800',
  },
  cameraBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBox: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 14,
    width: '100%',
  },
  actions: {
    width: '100%',
    marginTop: 22,
  },
});
