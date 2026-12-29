import React from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../hooks/useAuth';
import { useTheme } from '../../hooks/useTheme';

export const HeaderSignOutButton: React.FC = () => {
  const { logout } = useAuth();
  const { colors } = useTheme();

  const handlePress = () => {
    if (Platform.OS === 'web') {
      const webConfirm = (globalThis as { confirm?: (message?: string) => boolean }).confirm;
      const confirmed = typeof webConfirm === 'function'
        ? webConfirm('Are you sure you want to sign out of this account?')
        : true;
      if (confirmed) void logout();
      return;
    }

    Alert.alert(
      'Sign out',
      'Are you sure you want to sign out of this account?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => {
            void logout();
          },
        },
      ]
    );
  };

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel="Sign out"
      hitSlop={6}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Ionicons name="log-out-outline" size={22} color={colors.textPrimary} />
    </Pressable>
  );
};

export const HeaderAccountButton: React.FC = () => {
  const router = useRouter();
  const { colors } = useTheme();

  return (
    <Pressable
      onPress={() => router.push('/account' as never)}
      accessibilityRole="button"
      accessibilityLabel="Account and settings"
      hitSlop={6}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Ionicons name="person-circle-outline" size={24} color={colors.textPrimary} />
    </Pressable>
  );
};

export const HeaderActions: React.FC = () => (
  <View style={styles.actions}>
    <HeaderAccountButton />
    <HeaderSignOutButton />
  </View>
);

export function renderHeaderSignOut() {
  return <HeaderActions />;
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 4,
  },
  button: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
