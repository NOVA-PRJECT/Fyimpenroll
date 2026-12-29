import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { projectReadData } from '@fyimp/contracts';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { useLocalClock } from '../../src/hooks/useLocalClock';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { summarizeCampusRoster } from '../../src/api/schemas/portal.schema';
import { CatalogReadinessSchema, type CatalogReadiness } from '../../src/api/schemas/hod.schema';
import { queryKeys } from '../../src/lib/query-client';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Card } from '../../src/components/common/Card';
import { Badge } from '../../src/components/common/Badge';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import { ActionSheetModal } from '../../src/components/native/ActionSheetModal';

export default function HodHomeScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { colors, typography } = useTheme();
  const clock = useLocalClock();
  const [readinessOpen, setReadinessOpen] = useState(false);

  const deptId = profile?.department_id || '';
  const todayStr = new Date(Date.now() + 5.5 * 3600000).toISOString().split('T')[0];

  const { data, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: queryKeys.hod.absenceSummary(deptId, todayStr),
    queryFn: () => apiClient.get(`${API_ENDPOINTS.HOD_ABSENCE_SUMMARY}?date=${todayStr}`),
    select: response => summarizeCampusRoster(projectReadData('/api/attendance/campus/roster', response, clock)),
    enabled: !!deptId,
  });

  const readinessQuery = useQuery<CatalogReadiness>({
    queryKey: ['hod', 'catalog-readiness', deptId],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.HOD_CATALOG_READINESS, {
        schema: CatalogReadinessSchema,
      }),
    enabled: !!deptId,
  });

  const pullRefresh = usePullToRefresh(
    async () => {
      await Promise.all([
        freshRead(() => refetch()),
        freshRead(() => readinessQuery.refetch()),
      ]);
    },
    isLoading || isRefetching || readinessQuery.isRefetching
  );

  if (error && !data) {
    return (
      <ScreenContainer>
        <ErrorView message={error.message} onRetry={() => freshRead(() => refetch())} />
      </ScreenContainer>
    );
  }

  const rd = readinessQuery.data;

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <View style={styles.header}>
        <Text style={[typography.h2, { color: colors.textPrimary }]}>
          {profile?.department_name || 'Department'}
        </Text>
        <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
          Daily overview · {todayStr}
        </Text>
      </View>

      <View style={styles.quickRow}>
        {[
          { label: 'Roster', icon: 'people-outline' as const, path: '/(hod)/attendance' },
          { label: 'Courses', icon: 'book-outline' as const, path: '/(hod)/courses' },
          { label: 'Exports', icon: 'download-outline' as const, path: '/(hod)/exports' },
        ].map(item => (
          <Pressable
            key={item.label}
            accessibilityRole="button"
            onPress={() => router.push(item.path as never)}
            style={[styles.quickTile, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Ionicons name={item.icon} size={20} color={colors.primary} />
            <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '700', marginTop: 6 }]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.metricsGrid}>
        <Card variant="elevated" style={styles.metricCard}>
          <Text style={[typography.caption, { color: colors.textSecondary }]}>ENROLLED</Text>
          {isLoading ? (
            <SkeletonGroup><Skeleton height={28} width="60%" style={{ marginTop: 6 }} /></SkeletonGroup>
          ) : (
            <Text style={[typography.h1, { color: colors.primary, marginTop: 4 }]}>
              {data?.totalStudents ?? 0}
            </Text>
          )}
        </Card>
        <Card variant="elevated" style={styles.metricCard}>
          <Text style={[typography.caption, { color: colors.textSecondary }]}>ABSENT TODAY</Text>
          {isLoading ? (
            <SkeletonGroup><Skeleton height={28} width="60%" style={{ marginTop: 6 }} /></SkeletonGroup>
          ) : (
            <Text style={[typography.h1, { color: colors.danger, marginTop: 4 }]}>
              {data?.absentCount ?? 0}
            </Text>
          )}
        </Card>
      </View>

      <Card variant="outlined" style={styles.rateCard}>
        <View style={styles.rateRow}>
          <View style={{ flex: 1 }}>
            <Text style={[typography.h3, { color: colors.textPrimary }]}>
              Checkpoint Completion
            </Text>
            <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
              Verified checkpoints; pending excluded
            </Text>
          </View>
          {isLoading ? (
            <SkeletonGroup><Skeleton height={32} width={50} /></SkeletonGroup>
          ) : (
            <Text
              style={[
                typography.h1,
                {
                  color: (data?.attendanceRate ?? 100) >= 80 ? colors.success : colors.warning,
                  fontWeight: '800',
                },
              ]}
            >
              {data?.attendanceRate == null ? '—' : `${data.attendanceRate}%`}
            </Text>
          )}
        </View>
      </Card>

      {/* Catalog Readiness (Feature #11) */}
      <GroupedSection title="Catalog readiness">
        <GroupedRow
          icon={
            rd && rd.summary.missing === 0 && rd.summary.partial === 0
              ? 'checkmark-circle'
              : 'construct-outline'
          }
          iconBg={
            rd && rd.summary.missing === 0
              ? colors.successLight
              : colors.warningLight
          }
          iconColor={
            rd && rd.summary.missing === 0
              ? colors.success
              : colors.warning
          }
          title={
            readinessQuery.isLoading
              ? 'Checking catalogue…'
              : rd
              ? `${rd.summary.ready}/${rd.summary.total_semesters} semesters ready`
              : 'Readiness unavailable'
          }
          subtitle={
            rd
              ? `${rd.summary.partial} partial · ${rd.summary.missing} missing · ${rd.summary.advisory_warning_count} warnings`
              : 'Tap to inspect details'
          }
          onPress={() => rd && setReadinessOpen(true)}
        />
      </GroupedSection>

      <View style={styles.sectionHeader}>
        <Text style={[typography.h3, { color: colors.textPrimary }]}>
          Missed Campus Checkpoints
        </Text>
        <Pressable onPress={() => router.push('/(hod)/attendance' as never)} hitSlop={8}>
          <Text style={[typography.bodySmall, { color: colors.primary, fontWeight: '700' }]}>
            Full roster →
          </Text>
        </Pressable>
      </View>

      {isLoading ? (
        <SkeletonGroup>
          <Skeleton height={60} style={{ marginVertical: 4 }} />
          <Skeleton height={60} style={{ marginVertical: 4 }} />
        </SkeletonGroup>
      ) : data?.flaggedStudents && data.flaggedStudents.length > 0 ? (
        data.flaggedStudents.slice(0, 12).map((student: any) => (
          <Card key={student.id} variant="outlined" style={styles.flagCard}>
            <View style={styles.flagRow}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.bodyMedium, { color: colors.textPrimary }]}>
                  {student.full_name}
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  Reg: {student.register_number} · Sem {student.current_semester}
                </Text>
              </View>
              <Badge
                label={
                  student.morning.status === 'absent' && student.evening.status === 'absent'
                    ? 'Both missed'
                    : student.morning.status === 'absent'
                    ? 'Morning'
                    : 'Evening'
                }
                variant="danger"
              />
            </View>
          </Card>
        ))
      ) : (
        <Card variant="flat" style={styles.emptyCard}>
          <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center' }]}>
            No missed campus checkpoints for today.
          </Text>
        </Card>
      )}

      <ActionSheetModal
        visible={readinessOpen}
        title="Catalog readiness"
        subtitle={
          rd
            ? `${rd.summary.ready} ready · ${rd.summary.partial} partial · ${rd.summary.missing} missing`
            : undefined
        }
        onClose={() => setReadinessOpen(false)}
      >
        <GroupedSection title="Semesters">
          {(rd?.semesters ?? []).map(sem => (
            <GroupedRow
              key={sem.semester}
              icon={
                sem.status === 'ready'
                  ? 'checkmark-circle'
                  : sem.status === 'partial'
                  ? 'alert-circle'
                  : 'close-circle'
              }
              iconBg={
                sem.status === 'ready'
                  ? colors.successLight
                  : sem.status === 'partial'
                  ? colors.warningLight
                  : colors.dangerLight
              }
              iconColor={
                sem.status === 'ready'
                  ? colors.success
                  : sem.status === 'partial'
                  ? colors.warning
                  : colors.danger
              }
              title={`Semester ${sem.semester}`}
              subtitle={`${sem.course_count} courses · ${sem.pathway_count} pathways${
                sem.missing_elements.length > 0 ? ` · Missing: ${sem.missing_elements.join(', ')}` : ''
              }`}
              value={sem.status}
              showChevron={false}
            />
          ))}
        </GroupedSection>

        {rd && rd.advisory_warnings.length > 0 ? (
          <GroupedSection title={`Advisory warnings (${rd.advisory_warnings.length})`}>
            {rd.advisory_warnings.map((w, idx) => (
              <GroupedRow
                key={`${idx}-${w.course_code || w.type}`}
                icon="warning-outline"
                iconBg={colors.warningLight}
                iconColor={colors.warning}
                title={w.course_code ? `${w.course_code} (Sem ${w.semester ?? '—'})` : 'Advisory'}
                subtitle={w.message}
                showChevron={false}
              />
            ))}
          </GroupedSection>
        ) : null}
      </ActionSheetModal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: { marginBottom: 12 },
  quickRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  quickTile: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: 'center',
  },
  metricsGrid: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  metricCard: { flex: 1, padding: 16 },
  rateCard: { marginVertical: 8, padding: 16, marginBottom: 18 },
  rateRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  flagCard: { marginVertical: 4 },
  flagRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  emptyCard: { padding: 24, alignItems: 'center' },
});
