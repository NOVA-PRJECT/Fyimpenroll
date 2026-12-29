import React, { useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { useTheme } from '../../src/hooks/useTheme';
import { Input } from '../../src/components/common/Input';
import { Button } from '../../src/components/common/Button';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { colors, typography } = useTheme();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleRequest = async () => {
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Enter your valid university email address.');
      return;
    }
    Keyboard.dismiss();
    setSending(true);
    setError('');
    try {
      await apiClient.post(API_ENDPOINTS.AUTH_RECOVERY_REQUEST, { email: trimmed }, { skipAuth: true });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send recovery email. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={[styles.medallion, { backgroundColor: sent ? colors.successLight : colors.borderLight }]}>
            <Ionicons
              name={sent ? 'mail-open-outline' : 'key-outline'}
              size={34}
              color={sent ? colors.success : colors.primary}
            />
          </View>

          {sent ? (
            <>
              <Text style={[typography.h1, { color: colors.textPrimary, textAlign: 'center' }]}>
                Check your inbox
              </Text>
              <Text style={[typography.body, styles.lead, { color: colors.textSecondary }]}>
                If an account exists for {email.trim()}, we sent password reset instructions.
                Open the link in your email or paste its recovery code on the next screen.
              </Text>
            </>
          ) : (
            <>
              <Text style={[typography.h1, { color: colors.textPrimary, textAlign: 'center' }]}>
                Forgot your password?
              </Text>
              <Text style={[typography.body, styles.lead, { color: colors.textSecondary }]}>
                Enter your university email and we will send a secure reset link.
              </Text>
              {error ? (
                <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: colors.dangerLight }]}>
                  <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
                </View>
              ) : null}
              <Input
                label="University email"
                placeholder="you@university.edu"
                value={email}
                onChangeText={t => { setEmail(t); setError(''); }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                returnKeyType="send"
                onSubmitEditing={() => { void handleRequest(); }}
                leftIcon="mail-outline"
                editable={!sending}
              />
            </>
          )}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: colors.borderLight, backgroundColor: colors.background }]}>
          {sent ? (
            <>
              <Button
                title="I have a recovery code"
                onPress={() => router.push('/(auth)/reset-password')}
              />
              <Button
                title="Back to sign in"
                variant="outline"
                onPress={() => router.replace('/(auth)/login')}
                style={{ marginTop: 10 }}
              />
            </>
          ) : (
            <>
              <Button
                title={sending ? 'Sending link…' : 'Send reset link'}
                loading={sending}
                onPress={() => { void handleRequest(); }}
              />
              <Button
                title="Already have a reset link?"
                variant="secondary"
                onPress={() => router.push('/(auth)/reset-password')}
                style={{ marginTop: 10 }}
              />
            </>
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
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 24,
  },
  medallion: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 20,
  },
  lead: {
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 24,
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
