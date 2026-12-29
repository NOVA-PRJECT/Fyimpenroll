import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useSemester } from '../../src/hooks/useSemester';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { TimetableSlotSchema, type TimetableSlot } from '../../src/api/schemas/student.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { ActionSheetModal, SheetOptionRow } from '../../src/components/native/ActionSheetModal';

const DAYS = [
  { key: 1, short: 'Mon', label: 'Monday' },
  { key: 2, short: 'Tue', label: 'Tuesday' },
  { key: 3, short: 'Wed', label: 'Wednesday' },
  { key: 4, short: 'Thu', label: 'Thursday' },
  { key: 5, short: 'Fri', label: 'Friday' },
  { key: 6, short: 'Sat', label: 'Saturday' },
];

function todayIsoDayIst(): number {
  const ist = new Date(Date.now() + 5.5 * 3600000);
  const d = ist.getUTCDay();
  return d >= 1 && d <= 6 ? d : 1;
}

/**
 * Native Weekly Timetable using a horizontal day-pill strip and a vertical
 * time-rail timeline — tailored for one-handed phone scanning.
 */
export default function StudentTimetableScreen() {
  const { user } = useAuth();
  const { activeSemester, availableSemesters, setActiveSemester } = useSemester();
  const { colors, typography } = useTheme();
  const [selectedDay, setSelectedDay] = useState<number>(todayIsoDayIst);
  const [semSheetOpen, setSemSheetOpen] = useState(false);

  const query = useQuery<TimetableSlot[]>({
    queryKey: ['student', 'timetable', user?.id, activeSemester],
    queryFn: () =>
      apiClient.get(`${API_ENDPOINTS.STUDENT_TIMETABLE}?semester=${activeSemester}`, {
        schema: TimetableSlotSchema.array(),
      }),
    enabled: !!user?.id,
  });

  const pullRefresh = usePullToRefresh(
    () => freshRead(() => query.refetch()),
    query.isLoading || query.isRefetching
  );

  const dayCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of query.data ?? []) {
      const k = Number(s.day_of_week);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [query.data]);

  const daySlots = useMemo(
    () =>
      (query.data ?? [])
        .filter(s => Number(s.day_of_week) === selectedDay)
        .sort((a, b) => (a.period_index ?? 0) - (b.period_index ?? 0) || a.start_time.localeCompare(b.start_time)),
    [query.data, selectedDay]
  );

  const activeDayMeta = DAYS.find(d => d.key === selectedDay) ?? DAYS[0];

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <View style={styles.topRow}>
        <View>
          <Text style={[typography.h2, { color: colors.textPrimary }]}>{activeDayMeta.label}</Text>
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
            {daySlots.length} {daySlots.length === 1 ? 'period' : 'periods'} scheduled
          </Text>
        </View>
        {availableSemesters.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch semester"
            onPress={() => setSemSheetOpen(true)}
            style={[styles.semChip, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Text style={[typography.bodySmall, { color: colors.primary, fontWeight: '700' }]}>
              Sem {activeSemester}
            </Text>
            <Ionicons name="chevron-down" size={14} color={colors.primary} />
          </Pressable>
        ) : (
          <Badge label={`Sem ${activeSemester}`} variant="primary" />
        )}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.dayStrip}
      >
        {DAYS.map(day => {
          const active = day.key === selectedDay;
          const count = dayCounts.get(day.key) ?? 0;
          return (
            <Pressable
              key={day.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${day.label}, ${count} periods`}
              onPress={() => setSelectedDay(day.key)}
              style={[
                styles.dayPill,
                {
                  backgroundColor: active ? colors.primaryDark : colors.card,
                  borderColor: active ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[typography.bodySmall, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                {day.short}
              </Text>
              <Text
                style={[
                  typography.caption,
                  { color: active ? '#CBD5E1' : colors.textMuted, marginTop: 2 },
                ]}
              >
                {count}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {query.isError ? (
        <ErrorView
          message={query.error instanceof Error ? query.error.message : 'Could not load timetable.'}
          onRetry={() => freshRead(() => query.refetch())}
        />
      ) : query.isLoading ? (
        <SkeletonGroup>
          <Skeleton height={86} style={{ marginVertical: 6 }} />
          <Skeleton height={86} style={{ marginVertical: 6 }} />
          <Skeleton height={86} style={{ marginVertical: 6 }} />
        </SkeletonGroup>
      ) : daySlots.length === 0 ? (
        <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="sunny-outline" size={34} color={colors.textMuted} />
          <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 12 }]}>
            No classes on {activeDayMeta.label}
          </Text>
          <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', marginTop: 4 }]}>
            Pull down to refresh or tap another day above.
          </Text>
        </View>
      ) : (
        <View style={styles.timeline}>
          {daySlots.map((slot, idx) => (
            <View key={slot.id} style={styles.timelineRow}>
              <View style={styles.timeRail}>
                <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700' }]}>
                  {slot.start_time.slice(0, 5)}
                </Text>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {slot.end_time.slice(0, 5)}
                </Text>
                {idx < daySlots.length - 1 ? (
                  <View style={[styles.railLine, { backgroundColor: colors.border }]} />
                ) : null}
              </View>
              <View style={[styles.slotCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.slotHeader}>
                  <Badge label={slot.course_code} variant="primary" />
                  {slot.period_index != null ? (
                    <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
                      Period {slot.period_index}
                    </Text>
                  ) : null}
                </View>
                <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 8 }]}>
                  {slot.course_title}
                </Text>
                <View style={styles.metaRow}>
                  <Ionicons name="person-outline" size={14} color={colors.textSecondary} />
                  <Text style={[typography.caption, { color: colors.textSecondary }]}>
                    {slot.faculty_name || 'Faculty TBA'}
                  </Text>
                  {slot.room_number ? (
                    <>
                      <Text style={[typography.caption, { color: colors.textMuted }]}> · </Text>
                      <Ionicons name="location-outline" size={14} color={colors.textSecondary} />
                      <Text style={[typography.caption, { color: colors.textSecondary }]}>
                        {slot.room_number}
                      </Text>
                    </>
                  ) : null}
                </View>
              </View>
            </View>
          ))}
        </View>
      )}

      <ActionSheetModal
        visible={semSheetOpen}
        title="Select semester"
        onClose={() => setSemSheetOpen(false)}
      >
        {availableSemesters.map(sem => (
          <SheetOptionRow
            key={sem}
            title={`Semester ${sem}`}
            selected={sem === activeSemester}
            onPress={() => {
              setActiveSemester(sem);
              setSemSheetOpen(false);
            }}
          />
        ))}
      </ActionSheetModal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  semChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  dayStrip: {
    gap: 8,
    paddingBottom: 18,
  },
  dayPill: {
    width: 58,
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 10,
    alignItems: 'center',
  },
  timeline: {
    gap: 4,
  },
  timelineRow: {
    flexDirection: 'row',
    gap: 12,
  },
  timeRail: {
    width: 48,
    alignItems: 'flex-end',
    paddingTop: 12,
  },
  railLine: {
    width: 2,
    flex: 1,
    marginTop: 8,
    marginRight: 4,
    minHeight: 16,
  },
  slotCard: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  slotHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 8,
  },
  empty: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    paddingVertical: 40,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
});
