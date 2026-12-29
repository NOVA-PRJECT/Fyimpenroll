import React from 'react';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/hooks/useAuth';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { ProfilePhotoManager } from '../../src/components/native/ProfilePhotoManager';

export default function ProfilePhotoScreen() {
  const router = useRouter();
  const { profile, refreshProfile } = useAuth();

  return (
    <ScreenContainer scrollable>
      <ProfilePhotoManager
        photoUrl={profile?.profile_photo?.photoUrl}
        displayName={profile?.full_name}
        required={profile?.profile_photo?.required ?? false}
        onChanged={refreshProfile}
        onDone={() => router.back()}
      />
    </ScreenContainer>
  );
}
