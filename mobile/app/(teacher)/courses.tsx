import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  FacultyCoursesResponseSchema,
  type FacultyCoursesResponse,
} from '../../src/api/schemas/faculty.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';

export default function TeacherCoursesScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors, typography } = useTheme();
  const [selectedSem, setSelectedSem] = useState<number | 'all'>('all');

  const query = useQuery<FacultyCoursesResponse>({
    queryKey: ['faculty', 'courses', user?.id],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.FACULTY_COURSES, {
        schema: FacultyCoursesResponseSchema,
      }),
    enabled: !!user?.id,
  });

  const pullRefresh = usePullToRefresh(
    () => freshRead(() => query.refetch()),
    query.isLoading || query.isRefetching
  );

  const semesters = useMemo(() => {
    const s = new Set<number>();
    for (const c of query.data?.courses ?? []) s.add(c.semester);
    return [...s].sort((a, b) => a - b);
  }, [query.data]);

  const filtered = useMemo(
    () =>
      (query.data?.courses ?? []).filter(
        c => selectedSem === 'all' || c.semester === selectedSem
      ),
    [query.data, selectedSem]
  );

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <Text style={[typography.h2, { color: colors.textPrimary }]}>Assigned courses</Text>
      <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2, marginBottom: 14 }]}>
        Tap an action on any course to view rosters or manage internal marks.
      </Text>

      {semesters.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {(['all', ...semesters] as const).map(sem => {
            const active = selectedSem === sem;
            return (
              <Pressable
                key={String(sem)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setSelectedSem(sem)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primaryDark : colors.card,
                    borderColor: active ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {sem === 'all' ? 'All semesters' : `Sem ${sem}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {query.isError ? (
        <ErrorView
          message={query.error instanceof Error ? query.error.message : 'Could not load courses.'}
          onRetry={() => freshRead(() => query.refetch())}
        />
      ) : query.isLoading ? (
        <SkeletonGroup>
          <Skeleton height={116} style={{ marginVertical: 6 }} />
          <Skeleton height={116} style={{ marginVertical: 6 }} />
        </SkeletonGroup>
      ) : filtered.length === 0 ? (
        <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="book-outline" size={34} color={colors.textMuted} />
          <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 10 }]}>
            No courses assigned
          </Text>
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          {filtered.map(course => (
            <View
              key={course.delivery_id || course.id}
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <View style={styles.cardTop}>
                <Badge label={course.course_code} variant="primary" />
                <Text style={[typography.caption, { color: colors.textSecondary, fontWeight: '600' }]}>
                  Sem {course.semester} · {course.enrolled_count} students
                </Text>
              </View>
              <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 8 }]}>
                {course.title}
              </Text>
              <Text style={[typography.caption, { color: colors.textMuted, marginTop: 2 }]}>
                {course.category || 'Course'} · {course.credits} credits
              </Text>
              <View style={[styles.actionsRow, { borderTopColor: colors.borderLight }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`View roster for ${course.course_code}`}
                  onPress={() =>
                    router.push({
                      pathname: '/(teacher)/roster',
                      params: { courseId: course.id, deliveryId: course.delivery_id || '' },
                    } as never)
                  }
                  style={[styles.actionBtn, { backgroundColor: colors.borderLight }]}
                >
                  <Ionicons name="people-outline" size={16} color={colors.primary} />
                  <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
                    Roster
                  </Text>
                </Pressable>
                {course.delivery_id ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open internal assessments for ${course.course_code}`}
                    onPress={() =>
                      router.push({
                        pathname: '/(teacher)/assessments',
                        params: {
                          courseId: course.id,
                          deliveryId: course.delivery_id || '',
                          title: course.course_code,
                        },
                      } as never)
                    }
                    style={[styles.actionBtn, { backgroundColor: colors.borderLight }]}
                  >
                    <Ionicons name="stats-chart-outline" size={16} color={colors.primary} />
                    <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
                      Assessments
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Mark attendance for ${course.course_code}`}
                  onPress={() => router.push('/(teacher)/mark' as never)}
                  style={[styles.actionBtn, { backgroundColor: colors.primaryDark }]}
                >
                  <Ionicons name="checkbox-outline" size={16} color="#FFFFFF" />
                  <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                    Mark
                  </Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  chips: { gap: 8, paddingBottom: 14 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 14 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  empty: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 36, alignItems: 'center' },
});
