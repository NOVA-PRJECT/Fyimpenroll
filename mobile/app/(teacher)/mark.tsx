import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { useOfflineQueue } from '../../src/context/OfflineQueueContext';
import { useTheme } from '../../src/hooks/useTheme';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import type { z } from 'zod';
import { TeacherScheduleSchema } from '../../src/api/schemas/portal.schema';

type TeacherSchedule = z.infer<typeof TeacherScheduleSchema>;
import { Button } from '../../src/components/common/Button';
import { Badge } from '../../src/components/common/Badge';
import { Input } from '../../src/components/common/Input';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { ActionSheetModal } from '../../src/components/native/ActionSheetModal';
import { CopyPeriodSheet } from '../../src/components/teacher/CopyPeriodSheet';

interface Marks {
  attendance_date: string;
  revision: number;
  students: { id: string; full_name: string; register_number?: string | null; status: string }[];
  slot: { id: string; course_code: string; course_title: string; period_number: number };
}

function istDateOffset(daysBack = 0): string {
  const dt = new Date(Date.now() + 5.5 * 3600000 - daysBack * 86400000);
  return dt.toISOString().slice(0, 10);
}

interface DatedRosterProps {
  data: Marks;
  adjacentPracticalSlotId?: string | null;
  onSaved: () => void;
  onOpenCopy: () => void;
}

const DatedRoster: React.FC<DatedRosterProps> = ({
  data,
  adjacentPracticalSlotId,
  onSaved,
  onOpenCopy,
}) => {
  const { colors, typography } = useTheme();
  const [absent, setAbsent] = useState(
    () => new Set(data.students.filter(s => s.status === 'absent').map(s => s.id))
  );
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const { isOnline, enqueueAction } = useOfflineQueue();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.students;
    return data.students.filter(
      s =>
        s.full_name.toLowerCase().includes(q) ||
        (s.register_number || '').toLowerCase().includes(q)
    );
  }, [data.students, search]);

  const toggleStudent = (id: string) => {
    setAbsent(old => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    const payload = {
      timetable_slot_id: data.slot.id,
      attendance_date: data.attendance_date,
      expected_revision: data.revision,
      absent_student_ids: [...absent],
    };
    try {
      if (!isOnline) {
        await enqueueAction('PERIOD_MARKING', '/api/attendance/period/submit', payload);
        Alert.alert(
          'Saved offline',
          'This dated revision will sync for this account. Conflicting edits require review.'
        );
      } else {
        await apiClient.post('/api/attendance/period/submit', payload);
        Alert.alert('Saved', 'Period attendance updated successfully.');
        onSaved();
      }
    } catch (error) {
      Alert.alert(
        'Submission needs review',
        error instanceof Error ? error.message : 'Refresh the roster before retrying.'
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const presentCount = data.students.length - absent.size;

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.rosterToolbar}>
        <View style={{ flex: 1 }}>
          <Text style={[typography.h3, { color: colors.textPrimary }]}>
            {data.slot.course_code} · Period {data.slot.period_number}
          </Text>
          <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
            {data.slot.course_title} · Rev {data.revision}
          </Text>
        </View>
        {adjacentPracticalSlotId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy attendance to next practical period"
            onPress={onOpenCopy}
            style={[styles.toolChip, { backgroundColor: colors.card, borderColor: colors.primary }]}
          >
            <Ionicons name="copy-outline" size={14} color={colors.primary} />
            <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
              Copy →
            </Text>
          </Pressable>
        ) : null}
      </View>

      <Input
        placeholder="Search student or register number"
        value={search}
        onChangeText={setSearch}
        leftIcon="search-outline"
        autoCapitalize="none"
        autoCorrect={false}
      />

      <View style={styles.quickRow}>
        <Badge label={`${presentCount} Present`} variant="success" />
        <Badge label={`${absent.size} Absent`} variant="danger" />
        <Pressable
          accessibilityRole="button"
          onPress={() => setAbsent(new Set())}
          style={[styles.toolChip, { backgroundColor: colors.borderLight, borderColor: colors.border, marginLeft: 'auto' }]}
        >
          <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700' }]}>
            All present
          </Text>
        </Pressable>
      </View>

      <View style={[styles.rosterCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {filtered.map((student, idx) => {
          const isAbsent = absent.has(student.id);
          return (
            <Pressable
              key={student.id}
              accessibilityRole="switch"
              accessibilityState={{ checked: !isAbsent }}
              accessibilityLabel={`${student.full_name}, ${isAbsent ? 'absent' : 'present'}`}
              onPress={() => toggleStudent(student.id)}
              style={[
                styles.studentRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderLight },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[typography.bodyMedium, { color: colors.textPrimary }]}>
                  {student.full_name}
                </Text>
                {student.register_number ? (
                  <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 1 }]}>
                    {student.register_number}
                  </Text>
                ) : null}
              </View>
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor: isAbsent ? colors.dangerLight : colors.successLight,
                    borderColor: isAbsent ? colors.danger : colors.success,
                  },
                ]}
              >
                <Ionicons
                  name={isAbsent ? 'close-circle' : 'checkmark-circle'}
                  size={16}
                  color={isAbsent ? colors.danger : colors.success}
                />
                <Text
                  style={[
                    typography.caption,
                    { color: isAbsent ? colors.danger : colors.success, fontWeight: '800' },
                  ]}
                >
                  {isAbsent ? 'Absent' : 'Present'}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <Button
        title={busy ? 'Saving…' : isOnline ? `Save attendance (${presentCount}/${data.students.length})` : 'Save offline'}
        loading={busy}
        onPress={() => { void submit(); }}
        style={{ marginTop: 16 }}
      />
    </View>
  );
};

export default function PeriodMarkingScreen() {
  const params = useLocalSearchParams<{ slotId?: string; date?: string }>();
  const { user, role } = useAuth();
  const { colors, typography } = useTheme();
  const today = istDateOffset(0);
  const yesterday = istDateOffset(1);
  const [date, setDate] = useState(() => (typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today));
  const [slotId, setSlotId] = useState(() => (typeof params.slotId === 'string' ? params.slotId : ''));
  const [dateSheetOpen, setDateSheetOpen] = useState(false);
  const [customDate, setCustomDate] = useState(date);
  const [copyOpen, setCopyOpen] = useState(false);

  const allowed = role === 'teacher' || role === 'hod';
  const { pendingActions, clearAction } = useOfflineQueue();

  const schedule = useQuery<TeacherSchedule>({
    queryKey: ['dated-schedule', user?.id, date],
    queryFn: () =>
      apiClient.get<TeacherSchedule>(
        `/api/attendance/period/teacher-schedule?date=${encodeURIComponent(date)}`,
        { schema: TeacherScheduleSchema }
      ),
    enabled: allowed && /^\d{4}-\d{2}-\d{2}$/.test(date),
  });

  const activePeriod = useMemo(
    () => schedule.data?.periods.find(p => p.timetable_slot_id === slotId) ?? null,
    [schedule.data, slotId]
  );

  const marks = useQuery({
    queryKey: ['dated-marks', user?.id, slotId, date],
    queryFn: () =>
      apiClient.get<Marks>(
        `/api/attendance/period/slot-marks?slotId=${encodeURIComponent(slotId)}&date=${encodeURIComponent(date)}`
      ),
    enabled: allowed && !!slotId,
  });

  if (!allowed) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            Your role cannot mark period attendance.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {[
            { label: 'Today', value: today },
            { label: 'Yesterday', value: yesterday },
          ].map(item => {
            const active = date === item.value;
            return (
              <Pressable
                key={item.label}
                onPress={() => { setDate(item.value); setSlotId(''); }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primaryDark : colors.card,
                    borderColor: active ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {item.label} ({item.value.slice(5)})
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => { setCustomDate(date); setDateSheetOpen(true); }}
            style={[
              styles.chip,
              {
                backgroundColor: date !== today && date !== yesterday ? colors.primaryDark : colors.card,
                borderColor: date !== today && date !== yesterday ? colors.primaryDark : colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              },
            ]}
          >
            <Ionicons
              name="calendar-outline"
              size={14}
              color={date !== today && date !== yesterday ? '#FFFFFF' : colors.primary}
            />
            <Text
              style={[
                typography.caption,
                { color: date !== today && date !== yesterday ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' },
              ]}
            >
              {date !== today && date !== yesterday ? date : 'Pick date'}
            </Text>
          </Pressable>
        </ScrollView>

        {pendingActions.PERIOD_MARKING?.blockedReason ? (
          <View style={[styles.blockedBox, { backgroundColor: colors.warningLight, borderColor: colors.warning }]}>
            <Text style={[typography.bodySmall, { color: colors.warning, fontWeight: '700' }]}>
              Offline sync needs attention
            </Text>
            <Text style={[typography.caption, { color: colors.warning, marginTop: 4 }]}>
              {pendingActions.PERIOD_MARKING.blockedReason}
            </Text>
            <Button
              title="Discard queued marks & reload"
              variant="danger"
              onPress={() =>
                Alert.alert(
                  'Discard queued attendance?',
                  'All pending attendance actions for this account will be removed. Reload each class to review current marks.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Discard',
                      style: 'destructive',
                      onPress: () => {
                        void clearAction('PERIOD_MARKING').then(() => freshRead(() => marks.refetch()));
                      },
                    },
                  ]
                )
              }
              style={{ marginTop: 10, minHeight: 38 }}
            />
          </View>
        ) : null}

        {schedule.isLoading ? (
          <SkeletonGroup label="Loading schedule">
            <Skeleton height={54} style={{ marginBottom: 8 }} />
            <Skeleton height={54} />
          </SkeletonGroup>
        ) : schedule.isError ? (
          <ErrorView
            message={schedule.error instanceof Error ? schedule.error.message : 'Could not load schedule.'}
            onRetry={() => freshRead(() => schedule.refetch())}
          />
        ) : (schedule.data?.periods.length ?? 0) === 0 ? (
          <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name="calendar-clear-outline" size={32} color={colors.textMuted} />
            <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 8 }]}>
              No periods scheduled on {date}
            </Text>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {schedule.data!.periods.map(period => {
              const active = slotId === period.timetable_slot_id;
              return (
                <Pressable
                  key={period.timetable_slot_id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSlotId(period.timetable_slot_id)}
                  style={[
                    styles.slotPill,
                    {
                      backgroundColor: active ? colors.primaryDark : colors.card,
                      borderColor: active ? colors.primaryDark : colors.border,
                    },
                  ]}
                >
                  <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                    P{period.period_number} · {period.course_code}
                  </Text>
                  <Text style={[typography.caption, { color: active ? '#CBD5E1' : period.is_marked ? colors.success : colors.warning }]}>
                    {period.is_marked ? 'Marked' : 'Pending'}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {slotId ? (
          marks.isLoading ? (
            <SkeletonGroup label="Loading student roster">
              <Skeleton height={56} style={{ marginVertical: 4 }} />
              <Skeleton height={56} style={{ marginVertical: 4 }} />
              <Skeleton height={56} style={{ marginVertical: 4 }} />
            </SkeletonGroup>
          ) : marks.isError ? (
            <ErrorView
              message={marks.error instanceof Error ? marks.error.message : 'Could not load roster.'}
              onRetry={() => freshRead(() => marks.refetch())}
            />
          ) : marks.data ? (
            <DatedRoster
              key={`${slotId}:${date}:${marks.data.revision}`}
              data={marks.data}
              adjacentPracticalSlotId={activePeriod?.adjacent_practical_slot_id}
              onSaved={() => {
                void freshRead(() => schedule.refetch());
                void freshRead(() => marks.refetch());
              }}
              onOpenCopy={() => setCopyOpen(true)}
            />
          ) : null
        ) : (schedule.data?.periods.length ?? 0) > 0 ? (
          <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name="hand-left-outline" size={28} color={colors.textMuted} />
            <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 8 }]}>
              Tap a period above to load the student roster.
            </Text>
          </View>
        ) : null}

        <Button
          title="Reload current marks"
          variant="outline"
          onPress={() =>
            Alert.alert('Reload marks?', 'Unsaved selections will be discarded.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Reload',
                onPress: () => {
                  void freshRead(() => schedule.refetch());
                  if (slotId) void freshRead(() => marks.refetch());
                },
              },
            ])
          }
          style={{ marginTop: 14 }}
        />
      </ScrollView>

      <ActionSheetModal
        visible={dateSheetOpen}
        title="Pick attendance date"
        subtitle="Use YYYY-MM-DD (Asia/Kolkata)"
        onClose={() => setDateSheetOpen(false)}
        footer={
          <Button
            title="Load schedule"
            disabled={!/^\d{4}-\d{2}-\d{2}$/.test(customDate.trim())}
            onPress={() => {
              setDate(customDate.trim());
              setSlotId('');
              setDateSheetOpen(false);
            }}
          />
        }
      >
        <Input
          label="Date (YYYY-MM-DD)"
          value={customDate}
          onChangeText={setCustomDate}
          placeholder="2026-12-28"
          autoCapitalize="none"
          autoCorrect={false}
          leftIcon="calendar-outline"
        />
      </ActionSheetModal>

      {activePeriod?.adjacent_practical_slot_id && marks.data ? (
        <CopyPeriodSheet
          visible={copyOpen}
          sourceSlotId={activePeriod.timetable_slot_id}
          targetSlotId={activePeriod.adjacent_practical_slot_id}
          courseCode={activePeriod.course_code}
          sourcePeriod={activePeriod.period_number}
          date={date}
          onCopied={async () => {
            await freshRead(() => schedule.refetch());
          }}
          onClose={() => setCopyOpen(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  body: { padding: 16, paddingBottom: 32 },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  slotPill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9, alignItems: 'center', minWidth: 96 },
  rosterToolbar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, marginBottom: 10 },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  quickRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  rosterCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: 'hidden' },
  studentRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 10, minHeight: 56 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  blockedBox: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 12 },
  empty: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 32, alignItems: 'center', marginVertical: 8 },
});
