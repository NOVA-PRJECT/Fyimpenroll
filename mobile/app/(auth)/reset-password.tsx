import React, { useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { useTheme } from '../../src/hooks/useTheme';
import { Input } from '../../src/components/common/Input';
import { Button } from '../../src/components/common/Button';

function extractTokenHash(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const param = url.searchParams.get('token_hash');
    if (param) return param.trim();
  } catch {
    // Plain token hash pasted directly.
  }
  return trimmed;
}

export default function ResetPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token_hash?: string }>();
  const { colors, typography } = useTheme();
  const [tokenInput, setTokenInput] = useState(typeof params.token_hash === 'string' ? params.token_hash : '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async () => {
    const token_hash = extractTokenHash(tokenInput);
    if (!token_hash) {
      setError('Paste the recovery link or token from your email.');
      return;
    }
    if (password.length < 8) {
      setError('Use a new password of at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    Keyboard.dismiss();
    setSaving(true);
    setError('');
    try {
      await apiClient.post(
        API_ENDPOINTS.AUTH_COMPLETE_PASSWORD_RESET,
        { token_hash, newPassword: password },
        { skipAuth: true }
      );
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password. Request a fresh link.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {done ? (
            <View style={styles.center}>
              <View style={[styles.medallion, { backgroundColor: colors.successLight }]}>
                <Ionicons name="checkmark-circle-outline" size={38} color={colors.success} />
              </View>
              <Text style={[typography.h1, { color: colors.textPrimary, textAlign: 'center' }]}>
                Password updated
              </Text>
              <Text style={[typography.body, styles.lead, { color: colors.textSecondary }]}>
                You can now sign in with your new password.
              </Text>
            </View>
          ) : (
            <>
              <Text style={[typography.body, { color: colors.textSecondary, marginBottom: 20, lineHeight: 22 }]}>
                Paste the reset link (or token code) from your email and choose a strong new password.
              </Text>
              {error ? (
                <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: colors.dangerLight }]}>
                  <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
                </View>
              ) : null}
              <Input
                label="Recovery link or token"
                placeholder="Paste reset link or token"
                value={tokenInput}
                onChangeText={t => { setTokenInput(t); setError(''); }}
                autoCapitalize="none"
                autoCorrect={false}
                leftIcon="link-outline"
                editable={!saving}
              />
              <Input
                label="New password"
                placeholder="At least 8 characters"
                value={password}
                onChangeText={t => { setPassword(t); setError(''); }}
                isPassword
                autoCapitalize="none"
                autoCorrect={false}
                leftIcon="lock-closed-outline"
                editable={!saving}
              />
              <Input
                label="Confirm new password"
                placeholder="Re-enter new password"
                value={confirm}
                onChangeText={t => { setConfirm(t); setError(''); }}
                isPassword
                autoCapitalize="none"
                autoCorrect={false}
                leftIcon="shield-checkmark-outline"
                editable={!saving}
              />
            </>
          )}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: colors.borderLight, backgroundColor: colors.background }]}>
          {done ? (
            <Button title="Go to sign in" onPress={() => router.replace('/(auth)/login')} />
          ) : (
            <Button
              title={saving ? 'Updating password…' : 'Update password'}
              loading={saving}
              onPress={() => { void handleSubmit(); }}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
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
  center: {
    alignItems: 'center',
    paddingTop: 48,
  },
  medallion: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  lead: {
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 22,
  },
  banner: {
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
