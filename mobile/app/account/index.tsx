import React, { useState } from 'react';
import { Alert, Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { isValidRegisterNumber, normalizeRegisterNumber, registerNumberErrorMessage } from '@fyimp/contracts';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { ENV } from '../../src/config/env';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Button } from '../../src/components/common/Button';
import { Input } from '../../src/components/common/Input';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import { ActionSheetModal } from '../../src/components/native/ActionSheetModal';

const ROLE_LABELS: Record<string, string> = {
  student: 'Student',
  teacher: 'Teacher',
  teaching_staff: 'Teaching Staff',
  hod: 'Head of Department',
  campus_director: 'Campus Director',
  superadmin: 'Super Administrator',
};

/**
 * Native iOS/Android grouped Account & Settings hub shared across every role.
 */
export default function AccountHomeScreen() {
  const router = useRouter();
  const { user, role, profile, refreshProfile, logout } = useAuth();
  const { colors, typography } = useTheme();
  const [regSheetOpen, setRegSheetOpen] = useState(false);
  const [regInput, setRegInput] = useState('');
  const [regSaving, setRegSaving] = useState(false);
  const [regError, setRegError] = useState('');

  const initials = (profile?.full_name || user?.email || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(p => p[0]?.toUpperCase() || '')
    .join('') || 'U';

  const confirmLogout = () => {
    if (Platform.OS === 'web') {
      const webConfirm = (globalThis as { confirm?: (message?: string) => boolean }).confirm;
      if (typeof webConfirm !== 'function' || webConfirm('Are you sure you want to sign out?')) {
        void logout();
      }
      return;
    }
    Alert.alert('Sign out', 'Are you sure you want to sign out of this account?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => { void logout(); } },
    ]);
  };

  const regState = profile?.register_number;
  const normalizedReg = normalizeRegisterNumber(regInput);
  const regValid = isValidRegisterNumber(
    normalizedReg,
    regState?.department_code ?? undefined,
    regState?.academic_year_joined ?? undefined
  );

  const saveRegisterNumber = async () => {
    if (!regValid) return;
    setRegSaving(true);
    setRegError('');
    try {
      await apiClient.post(API_ENDPOINTS.STUDENT_REGISTER_NUMBER, {
        register_number: normalizedReg,
      });
      await refreshProfile();
      setRegSheetOpen(false);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Could not update register number.');
    } finally {
      setRegSaving(false);
    }
  };

  return (
    <ScreenContainer scrollable>
      <View style={[styles.profileHero, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Pressable
          onPress={() => role === 'student' && router.push('/account/profile-photo')}
          accessibilityRole={role === 'student' ? 'button' : 'image'}
          accessibilityLabel={role === 'student' ? 'Edit profile photo' : 'Profile avatar'}
          style={styles.avatarWrap}
        >
          {profile?.profile_photo?.photoUrl ? (
            <Image source={{ uri: profile.profile_photo.photoUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, { backgroundColor: colors.primaryDark }]}>
              <Text style={styles.initials}>{initials}</Text>
            </View>
          )}
          {role === 'student' ? (
            <View style={[styles.editDot, { backgroundColor: colors.primary, borderColor: colors.card }]}>
              <Ionicons name="camera" size={13} color="#FFFFFF" />
            </View>
          ) : null}
        </Pressable>
        <Text style={[typography.h2, { color: colors.textPrimary, marginTop: 12, textAlign: 'center' }]}>
          {profile?.full_name || user?.email || 'Account'}
        </Text>
        <View style={{ marginTop: 6 }}>
          <Badge label={ROLE_LABELS[role || ''] || role || 'User'} variant="primary" />
        </View>
        {user?.email ? (
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 6 }]}>
            {user.email}
          </Text>
        ) : null}
        {profile?.department_name || profile?.campus_name ? (
          <Text style={[typography.caption, { color: colors.textMuted, marginTop: 4 }]}>
            {[profile?.department_name, profile?.campus_name].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>

      <GroupedSection title="Security">
        <GroupedRow
          icon="key-outline"
          title="Change password"
          subtitle="Update your portal sign-in password"
          onPress={() => router.push('/account/change-password')}
        />
      </GroupedSection>

      {role === 'student' ? (
        <GroupedSection title="Student profile">
          <GroupedRow
            icon="camera-outline"
            title="Profile photo"
            subtitle={profile?.profile_photo?.completed ? 'Uploaded' : 'Add your portrait'}
            onPress={() => router.push('/account/profile-photo')}
          />
          <GroupedRow
            icon="card-outline"
            title="Register number"
            value={regState?.value || 'Not set'}
            onPress={() => {
              setRegInput(regState?.value?.toUpperCase() || '');
              setRegError('');
              setRegSheetOpen(true);
            }}
          />
          {profile?.past_registration?.enabled ? (
            <GroupedRow
              icon="time-outline"
              title="Past semester records"
              subtitle={
                profile.past_registration.missing_semesters.length > 0
                  ? `${profile.past_registration.missing_semesters.length} pending`
                  : 'All submitted'
              }
              onPress={() => router.push('/account/past-registrations')}
            />
          ) : null}
        </GroupedSection>
      ) : null}

      <GroupedSection title="Legal & info">
        <GroupedRow
          icon="shield-checkmark-outline"
          title="Privacy policy"
          subtitle="Opens in browser"
          onPress={() => { void Linking.openURL(`${ENV.PORTAL_URL}/privacy-policy`); }}
        />
        <GroupedRow
          icon="document-text-outline"
          title="Terms of use"
          subtitle="Opens in browser"
          onPress={() => { void Linking.openURL(`${ENV.PORTAL_URL}/terms-of-use`); }}
        />
        <GroupedRow
          icon="information-circle-outline"
          title="App version"
          value="7.1.0 (SDK 58)"
          showChevron={false}
        />
      </GroupedSection>

      <GroupedSection>
        <GroupedRow
          icon="log-out-outline"
          title="Sign out"
          destructive
          showChevron={false}
          onPress={confirmLogout}
        />
      </GroupedSection>

      <ActionSheetModal
        visible={regSheetOpen}
        title="Register number"
        subtitle={
          regState?.format_hint ||
          registerNumberErrorMessage(regState?.department_code, regState?.academic_year_joined)
        }
        onClose={() => !regSaving && setRegSheetOpen(false)}
        footer={
          <Button
            title={regSaving ? 'Saving…' : 'Save register number'}
            loading={regSaving}
            disabled={regSaving || !regValid}
            onPress={() => { void saveRegisterNumber(); }}
          />
        }
      >
        <Input
          label="University register number"
          placeholder={regState?.expected_prefix ? `${regState.expected_prefix}ICSR024` : 'IT25ICSR024'}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={11}
          value={regInput}
          onChangeText={t => { setRegInput(t.toUpperCase()); setRegError(''); }}
          leftIcon={regValid ? 'checkmark-circle' : 'id-card-outline'}
          error={regError || undefined}
        />
      </ActionSheetModal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  profileHero: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatar: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
  },
  editDot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
