import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../common/Button';
import { ActionSheetModal } from '../native/ActionSheetModal';
import { GroupedRow, GroupedSection } from '../native/GroupedList';

interface CopyPeriodSheetProps {
  visible: boolean;
  sourceSlotId: string;
  targetSlotId: string;
  courseCode: string;
  sourcePeriod: number;
  date: string;
  onCopied: () => Promise<void> | void;
  onClose: () => void;
}

/**
 * Native slide-up sheet to copy practical period attendance into the adjacent
 * lab period within the same session block.
 */
export const CopyPeriodSheet: React.FC<CopyPeriodSheetProps> = ({
  visible,
  sourceSlotId,
  targetSlotId,
  courseCode,
  sourcePeriod,
  date,
  onCopied,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [overwrite, setOverwrite] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState('');

  const targetQuery = useQuery({
    queryKey: ['dated-marks-target', targetSlotId, date],
    queryFn: () =>
      apiClient.get<{ revision: number; slot: { period_number: number }; students: { status: string }[] }>(
        `/api/attendance/period/slot-marks?slotId=${encodeURIComponent(targetSlotId)}&date=${encodeURIComponent(date)}`
      ),
    enabled: visible && !!targetSlotId && !!date,
  });

  const targetAlreadyMarked = (targetQuery.data?.revision ?? 0) > 0;

  const handleCopy = async () => {
    if (!targetQuery.data) return;
    if (targetAlreadyMarked && !overwrite) {
      setError('Enable overwrite to replace the marks already saved in the next period.');
      return;
    }
    setCopying(true);
    setError('');
    try {
      await apiClient.post(API_ENDPOINTS.PERIOD_COPY_NEXT, {
        source_slot_id: sourceSlotId,
        target_slot_id: targetSlotId,
        attendance_date: date,
        expected_target_revision: targetQuery.data.revision,
        overwrite: targetAlreadyMarked ? overwrite : false,
      });
      await onCopied();
      Alert.alert(
        'Copied',
        `Attendance copied from Period ${sourcePeriod} to Period ${targetQuery.data.slot.period_number}.`
      );
      setOverwrite(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not copy practical attendance.');
    } finally {
      setCopying(false);
    }
  };

  return (
    <ActionSheetModal
      visible={visible}
      title="Copy to next period"
      subtitle={`${courseCode} · ${date}`}
      onClose={() => {
        if (copying) return;
        setError('');
        setOverwrite(false);
        onClose();
      }}
      footer={
        <Button
          title={copying ? 'Copying…' : 'Copy attendance'}
          loading={copying}
          disabled={copying || !targetQuery.data || (targetAlreadyMarked && !overwrite)}
          onPress={() => { void handleCopy(); }}
        />
      }
    >
      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}

      {targetQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 8 }]}>
            Checking next period status…
          </Text>
        </View>
      ) : targetQuery.isError ? (
        <Text style={[typography.bodySmall, { color: colors.danger }]}>
          {targetQuery.error instanceof Error ? targetQuery.error.message : 'Could not inspect target period.'}
        </Text>
      ) : (
        <GroupedSection>
          <GroupedRow
            icon="copy-outline"
            title={`Period ${sourcePeriod} → Period ${targetQuery.data.slot.period_number}`}
            subtitle={
              targetAlreadyMarked
                ? `Target already marked (rev ${targetQuery.data.revision})`
                : 'Target period has no saved marks yet'
            }
            showChevron={false}
          />
          {targetAlreadyMarked ? (
            <GroupedRow
              icon="warning-outline"
              iconBg={colors.warningLight}
              iconColor={colors.warning}
              title="Overwrite existing marks"
              subtitle="Replaces marks in the next period atomically"
              showChevron={false}
              rightElement={
                <Switch
                  value={overwrite}
                  onValueChange={v => { setOverwrite(v); setError(''); }}
                  accessibilityLabel="Overwrite existing marks in next period"
                />
              }
            />
          ) : null}
        </GroupedSection>
      )}
    </ActionSheetModal>
  );
};

const styles = StyleSheet.create({
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 10 },
  center: { alignItems: 'center', paddingVertical: 18 },
});
