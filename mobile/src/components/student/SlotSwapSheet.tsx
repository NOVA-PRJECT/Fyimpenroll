import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import {
  AvailableSeatsResponseSchema,
  type AvailableSeatsResponse,
  type RegistrationCourse,
} from '../../api/schemas/registration.schema';
import { useTheme } from '../../hooks/useTheme';
import { Input } from '../common/Input';
import { ErrorView } from '../common/ErrorView';
import { ActionSheetModal, SheetOptionRow } from '../native/ActionSheetModal';

interface SlotSwapSheetProps {
  visible: boolean;
  semester: number;
  slotKey: string;
  slotLabel: string;
  pathwayId: string;
  currentCourseId: string | null;
  swapsRemaining: number;
  onSwapped: () => Promise<void> | void;
  onClose: () => void;
}

/**
 * Post-allocation native slide-up sheet showing real-time open seats and
 * confirming a direct slot swap.
 */
export const SlotSwapSheet: React.FC<SlotSwapSheetProps> = ({
  visible,
  semester,
  slotKey,
  slotLabel,
  pathwayId,
  currentCourseId,
  swapsRemaining,
  onSwapped,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [search, setSearch] = useState('');
  const [swapping, setSwapping] = useState(false);
  const [error, setError] = useState('');

  const query = useQuery<AvailableSeatsResponse>({
    queryKey: ['registrations', 'available-seats', semester, slotKey, pathwayId],
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.REG_AVAILABLE_SEATS}?semester=${semester}&slot_key=${encodeURIComponent(slotKey)}&pathway_id=${encodeURIComponent(pathwayId)}`,
        { schema: AvailableSeatsResponseSchema }
      ),
    enabled: visible && !!slotKey && !!pathwayId,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (query.data?.courses ?? []).filter(c => c.id !== currentCourseId);
    if (!q) return list;
    return list.filter(
      c =>
        c.course_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.department_name || '').toLowerCase().includes(q)
    );
  }, [query.data, currentCourseId, search]);

  const confirmSwap = (course: RegistrationCourse) => {
    if (swapsRemaining <= 0) {
      setError('You have used all 3 slot changes for this rolling 27-hour window.');
      return;
    }
    Alert.alert(
      'Swap course?',
      `Switch ${slotLabel} to ${course.course_code} · ${course.title}? (${swapsRemaining} change${swapsRemaining === 1 ? '' : 's'} remaining)`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Swap now',
          onPress: () => {
            setSwapping(true);
            setError('');
            void apiClient
              .post(API_ENDPOINTS.REG_UPDATE_SLOT, {
                slot_key: slotKey,
                course_id: course.id,
              })
              .then(async () => {
                setSearch('');
                await onSwapped();
                onClose();
              })
              .catch(err => setError(err instanceof Error ? err.message : 'Swap failed. Try again.'))
              .finally(() => setSwapping(false));
          },
        },
      ]
    );
  };

  return (
    <ActionSheetModal
      visible={visible}
      title={`Swap ${slotLabel}`}
      subtitle={`${swapsRemaining} change${swapsRemaining === 1 ? '' : 's'} left in this 27h window`}
      onClose={() => {
        if (swapping) return;
        setSearch('');
        setError('');
        onClose();
      }}
    >
      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}

      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 10 }]}>
            Checking live seat availability…
          </Text>
        </View>
      ) : query.isError ? (
        <ErrorView
          message={query.error instanceof Error ? query.error.message : 'Could not load open seats.'}
          onRetry={() => { void query.refetch(); }}
        />
      ) : query.data?.isFixed ? (
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 20 }]}>
          {query.data.message || 'Fixed core slots cannot be changed.'}
        </Text>
      ) : (
        <>
          <Input
            placeholder="Search available courses"
            value={search}
            onChangeText={setSearch}
            leftIcon="search-outline"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {filtered.map(course => (
            <SheetOptionRow
              key={course.id}
              title={`${course.course_code} · ${course.title}`}
              subtitle={course.department_name || course.category}
              meta={`${course.remaining_seats ?? 0} left`}
              onPress={() => confirmSwap(course)}
            />
          ))}
          {filtered.length === 0 ? (
            <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 20 }]}>
              No other courses with open seats for this slot.
            </Text>
          ) : null}
        </>
      )}
      {swapping ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 6 }]}>
            Updating your seat…
          </Text>
        </View>
      ) : null}
    </ActionSheetModal>
  );
};

const styles = StyleSheet.create({
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 10 },
  center: { alignItems: 'center', paddingVertical: 20 },
});
