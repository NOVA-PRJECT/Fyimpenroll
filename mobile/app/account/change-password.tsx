import React, { useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { Input } from '../../src/components/common/Input';
import { Button } from '../../src/components/common/Button';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const { refreshProfile } = useAuth();
  const { colors, typography } = useTheme();
  const [current, setCurrent] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const mismatch = confirm.length > 0 && nextPass !== confirm;

  const handleSave = async () => {
    if (!current || nextPass.length < 8 || nextPass !== confirm) return;
    Keyboard.dismiss();
    setSaving(true);
    setError('');
    try {
      const result = await apiClient.post(API_ENDPOINTS.AUTH_CHANGE_PASSWORD, {
        current_password: current,
        new_password: nextPass,
      });
      if (result.token && result.refreshToken) {
        await supabase.auth.setSession({
          access_token: result.token,
          refresh_token: result.refreshToken,
        });
      } else {
        await supabase.auth.refreshSession();
      }
      setCurrent('');
      setNextPass('');
      setConfirm('');
      await refreshProfile();
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {done ? (
            <View style={styles.done}>
              <View style={[styles.circle, { backgroundColor: colors.successLight }]}>
                <Ionicons name="checkmark-circle-outline" size={38} color={colors.success} />
              </View>
              <Text style={[typography.h2, { color: colors.textPrimary }]}>Password changed</Text>
              <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 8 }]}>
                Your session stays signed in with the new password.
              </Text>
            </View>
          ) : (
            <>
              {error ? (
                <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
                  <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
                </View>
              ) : null}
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
                value={nextPass}
                onChangeText={t => { setNextPass(t); setError(''); }}
                isPassword
                leftIcon="lock-closed-outline"
              />
              <Input
                label="Confirm new password"
                placeholder="Re-enter new password"
                value={confirm}
                onChangeText={t => { setConfirm(t); setError(''); }}
                isPassword
                leftIcon="shield-checkmark-outline"
                error={mismatch ? 'Passwords do not match.' : undefined}
              />
            </>
          )}
        </ScrollView>
        <View style={[styles.footer, { borderTopColor: colors.borderLight, backgroundColor: colors.background }]}>
          {done ? (
            <Button title="Done" onPress={() => router.back()} />
          ) : (
            <Button
              title={saving ? 'Saving…' : 'Update password'}
              loading={saving}
              disabled={saving || !current || nextPass.length < 8 || nextPass !== confirm}
              onPress={() => { void handleSave(); }}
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
  body: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24 },
  done: { alignItems: 'center', paddingTop: 48 },
  circle: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 16 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20, paddingVertical: 14 },
});
