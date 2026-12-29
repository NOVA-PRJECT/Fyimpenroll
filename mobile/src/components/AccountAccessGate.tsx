import React, { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { isValidRegisterNumber, normalizeRegisterNumber, registerNumberErrorMessage } from '@fyimp/contracts';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../hooks/useTheme';
import { apiClient } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import { supabase } from '../lib/supabase';
import { ENV } from '../config/env';
import { Input } from './common/Input';
import { Button } from './common/Button';
import { GroupedRow, GroupedSection } from './native/GroupedList';
import { StepperHeader } from './native/StepperHeader';
import { ProfilePhotoManager } from './native/ProfilePhotoManager';
import { PastRegistrationsWizard } from './native/PastRegistrationsWizard';

export function AccountAccessGate({ children }: { children: React.ReactNode }) {
  const { user, role, profile, refreshProfile, logout } = useAuth();
  const { colors, typography } = useTheme();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsSync, setNeedsSync] = useState(false);
  const [regInput, setRegInput] = useState('');

  const consent = useQuery({
    queryKey: ['consent', user?.id],
    queryFn: () =>
      apiClient.get<{ accepted: boolean; currentVersion: string }>(API_ENDPOINTS.CONSENT_STATUS),
    enabled: !!user,
  });

  if (!user) return <>{children}</>;

  const renderShell = (
    body: React.ReactNode,
    footer?: React.ReactNode,
    scrollable = true
  ) => (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        {scrollable ? (
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {body}
          </ScrollView>
        ) : (
          <View style={styles.centerBody}>{body}</View>
        )}
        {footer ? (
          <View style={[styles.footer, { borderTopColor: colors.borderLight, backgroundColor: colors.background }]}>
            {footer}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );

  if (!profile) {
    return renderShell(
      <>
        <View style={[styles.iconCircle, { backgroundColor: colors.dangerLight }]}>
          <Ionicons name="cloud-offline-outline" size={32} color={colors.danger} />
        </View>
        <Text style={[typography.h2, { color: colors.textPrimary, textAlign: 'center' }]}>
          Account status unavailable
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 8 }]}>
          Check your connection and retry loading your account.
        </Text>
      </>,
      <>
        <Button title="Retry" onPress={() => { void refreshProfile(); }} />
        <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} style={{ marginTop: 10 }} />
      </>,
      false
    );
  }

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const totalSteps = role === 'student' ? 5 : 2;

  if (profile.must_change_password) {
    const mismatch = confirmPassword.length > 0 && password !== confirmPassword;
    return renderShell(
      <>
        <StepperHeader
          step={1}
          totalSteps={totalSteps}
          title="Update password"
          subtitle="Set a personal password of at least 8 characters to secure your account."
        />
        {error ? (
          <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
            <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
          </View>
        ) : null}
        {!needsSync ? (
          <>
            <Input
              label="Current password"
              placeholder="Enter current password"
              value={current}
              onChangeText={t => { setCurrent(t); setError(''); }}
              isPassword
              leftIcon="key-outline"
            />
            <Input
              label="New password"
              placeholder="At least 8 characters"
              value={password}
              onChangeText={t => { setPassword(t); setError(''); }}
              isPassword
              leftIcon="lock-closed-outline"
            />
            <Input
              label="Confirm new password"
              placeholder="Re-enter new password"
              value={confirmPassword}
              onChangeText={t => { setConfirmPassword(t); setError(''); }}
              isPassword
              leftIcon="shield-checkmark-outline"
              error={mismatch ? 'Passwords do not match.' : undefined}
            />
          </>
        ) : (
          <GroupedSection>
            <GroupedRow
              icon="sync-outline"
              title="Finish syncing password status"
              subtitle="Your password was updated; tap below to complete account verification."
              showChevron={false}
            />
          </GroupedSection>
        )}
      </>,
      <>
        <Button
          title={needsSync ? 'Retry synchronization' : 'Update & continue'}
          loading={busy}
          disabled={
            busy ||
            (!needsSync && (current.length === 0 || password.length < 8 || password !== confirmPassword))
          }
          onPress={() =>
            void run(async () => {
              const result = await apiClient.post(
                needsSync ? API_ENDPOINTS.AUTH_SYNC_PASSWORD_STATUS : API_ENDPOINTS.AUTH_CHANGE_PASSWORD,
                needsSync ? {} : { current_password: current, new_password: password }
              );
              if (!result.success) {
                setNeedsSync(true);
                throw new Error(result.message || 'Could not finish password update.');
              }
              if (result.token && result.refreshToken) {
                await supabase.auth.setSession({
                  access_token: result.token,
                  refresh_token: result.refreshToken,
                });
              } else {
                await supabase.auth.refreshSession();
              }
              setCurrent('');
              setPassword('');
              setConfirmPassword('');
              setNeedsSync(false);
              await refreshProfile();
            })
          }
        />
        <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} style={{ marginTop: 10 }} />
      </>
    );
  }

  if (consent.isPending || consent.isError) {
    return renderShell(
      <>
        <View style={[styles.iconCircle, { backgroundColor: colors.borderLight }]}>
          <Ionicons
            name={consent.isPending ? 'shield-half-outline' : 'cloud-offline-outline'}
            size={32}
            color={consent.isPending ? colors.primary : colors.danger}
          />
        </View>
        <Text style={[typography.h2, { color: colors.textPrimary, textAlign: 'center' }]}>
          {consent.isPending ? 'Checking consent…' : 'Consent service unavailable'}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 8 }]}>
          {consent.isPending
            ? 'Verifying your latest privacy policy acceptance.'
            : 'Your session is preserved. Retry when back online.'}
        </Text>
      </>,
      consent.isError ? (
        <>
          <Button title="Retry" onPress={() => { void consent.refetch(); }} />
          <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} style={{ marginTop: 10 }} />
        </>
      ) : undefined,
      false
    );
  }

  if (!consent.data?.accepted) {
    return renderShell(
      <>
        <StepperHeader
          step={2}
          totalSteps={totalSteps}
          title="Privacy & terms"
          subtitle={`Policy version ${consent.data?.currentVersion}. Review before continuing.`}
        />
        <GroupedSection title="How FYIMP uses your data">
          <GroupedRow
            icon="school-outline"
            title="Academic administration"
            subtitle="Identity, registrations, timetable, and attendance are used solely by your institution."
            showChevron={false}
          />
          <GroupedRow
            icon="location-outline"
            title="Campus location checks"
            subtitle="Validates campus sign-in presence; raw GPS coordinates are not retained by the backend."
            showChevron={false}
          />
          <GroupedRow
            icon="document-text-outline"
            title="Internal assessments"
            subtitle="Assigned teachers share marks inside FYIMP. Totals are calculated locally by the server."
            showChevron={false}
          />
        </GroupedSection>
        <GroupedSection title="Read full policies">
          <GroupedRow
            icon="shield-checkmark-outline"
            title="Privacy policy"
            subtitle="Opens in your browser"
            onPress={() => { void Linking.openURL(`${ENV.PORTAL_URL}/privacy-policy`); }}
          />
          <GroupedRow
            icon="reader-outline"
            title="Terms of use"
            subtitle="Opens in your browser"
            onPress={() => { void Linking.openURL(`${ENV.PORTAL_URL}/terms-of-use`); }}
          />
        </GroupedSection>
        {error ? (
          <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
            <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
          </View>
        ) : null}
      </>,
      <>
        <Button
          title="I agree and continue"
          loading={busy}
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await apiClient.post(API_ENDPOINTS.CONSENT_ACCEPT, {
                policy_version: consent.data?.currentVersion,
              });
              await supabase.auth.refreshSession();
              await consent.refetch();
            })
          }
        />
        <Button
          title="Decline and sign out"
          variant="outline"
          disabled={busy}
          onPress={() => { void logout(); }}
          style={{ marginTop: 10 }}
        />
      </>
    );
  }

  if (profile.profile_photo?.required) {
    return renderShell(
      <>
        <StepperHeader
          step={3}
          totalSteps={totalSteps}
          title="Add your profile photo"
          subtitle="Upload a clear portrait to continue to your student portal."
        />
        <ProfilePhotoManager
          photoUrl={profile.profile_photo.photoUrl}
          displayName={profile.full_name}
          required
          onChanged={refreshProfile}
        />
      </>,
      <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} />
    );
  }

  if (profile.register_number?.required) {
    const regState = profile.register_number;
    const normalized = normalizeRegisterNumber(regInput);
    const valid = isValidRegisterNumber(
      normalized,
      regState.department_code ?? undefined,
      regState.academic_year_joined ?? undefined
    );
    const hint =
      regState.format_hint ||
      registerNumberErrorMessage(regState.department_code, regState.academic_year_joined);

    return renderShell(
      <>
        <StepperHeader
          step={4}
          totalSteps={totalSteps}
          title="University register number"
          subtitle="Semester 2 and higher students must record their official register number."
        />
        <GroupedSection>
          <GroupedRow
            icon="card-outline"
            title="Expected format"
            subtitle={hint}
            value={regState.value || 'Not set'}
            showChevron={false}
          />
        </GroupedSection>
        <Input
          label="Register number"
          placeholder={regState.expected_prefix ? `${regState.expected_prefix}ICSR024` : 'IT25ICSR024'}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={11}
          value={regInput}
          onChangeText={t => { setRegInput(t.toUpperCase()); setError(''); }}
          leftIcon={valid ? 'checkmark-circle' : 'id-card-outline'}
          error={error || undefined}
        />
      </>,
      <>
        <Button
          title="Save & continue"
          loading={busy}
          disabled={busy || !valid}
          onPress={() =>
            void run(async () => {
              await apiClient.post(API_ENDPOINTS.STUDENT_REGISTER_NUMBER, {
                register_number: normalized,
              });
              setRegInput('');
              await refreshProfile();
            })
          }
        />
        <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} style={{ marginTop: 10 }} />
      </>
    );
  }

  if (profile.past_registration?.required && profile.past_registration.missing_semesters.length > 0) {
    return renderShell(
      <>
        <StepperHeader
          step={5}
          totalSteps={totalSteps}
          title="Past semester records"
          subtitle="Record your previously taken subjects for each missing semester."
        />
        <PastRegistrationsWizard
          missingSemesters={profile.past_registration.missing_semesters}
          onCompleted={refreshProfile}
        />
      </>,
      <Button title="Sign out" variant="outline" onPress={() => { void logout(); }} />
    );
  }

  return <>{children}</>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  body: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
  },
  centerBody: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
});
