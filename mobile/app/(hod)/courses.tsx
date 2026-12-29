import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { HodCourseSchema, type HodCourse } from '../../src/api/schemas/hod.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Button } from '../../src/components/common/Button';
import { Input } from '../../src/components/common/Input';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import { CourseEditorSheet } from '../../src/components/hod/CourseEditorSheet';

export default function HodCoursesScreen() {
  const { user } = useAuth();
  const { colors, typography } = useTheme();
  const [semester, setSemester] = useState(1);
  const [ownOnly, setOwnOnly] = useState(true);
  const [search, setSearch] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<HodCourse | null>(null);

  const query = useQuery<HodCourse[]>({
    queryKey: ['hod', 'courses', user?.id, semester, ownOnly],
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.HOD_COURSES}?semester=${semester}&own=${ownOnly ? 'true' : 'false'}`,
        { schema: HodCourseSchema.array() }
      ),
    enabled: !!user?.id,
  });

  const pullRefresh = usePullToRefresh(
    () => freshRead(() => query.refetch()),
    query.isLoading || query.isRefetching
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (query.data ?? []).filter(
      c =>
        !q ||
        c.course_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [query.data, search]);

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <View style={styles.topRow}>
        <View style={[styles.segmented, { backgroundColor: colors.borderLight }]}>
          {[
            { label: 'Own Dept', own: true },
            { label: 'Campus', own: false },
          ].map(opt => {
            const active = ownOnly === opt.own;
            return (
              <Pressable
                key={opt.label}
                onPress={() => setOwnOnly(opt.own)}
                style={[
                  styles.segment,
                  active && { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
                ]}
              >
                <Text style={[typography.caption, { color: active ? colors.textPrimary : colors.textSecondary, fontWeight: active ? '700' : '500' }]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Button
          title="New"
          icon={<Ionicons name="add" size={16} color="#FFFFFF" />}
          onPress={() => { setEditing(null); setSheetOpen(true); }}
          style={{ minHeight: 40, paddingHorizontal: 14 }}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(sem => {
          const active = semester === sem;
          return (
            <Pressable
              key={sem}
              onPress={() => setSemester(sem)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primaryDark : colors.card,
                  borderColor: active ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                Sem {sem}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Input
        placeholder="Search code, title, or category"
        value={search}
        onChangeText={setSearch}
        leftIcon="search-outline"
        autoCapitalize="none"
        autoCorrect={false}
      />

      {query.isError ? (
        <ErrorView message={query.error.message} onRetry={() => freshRead(() => query.refetch())} />
      ) : query.isLoading ? (
        <SkeletonGroup>
          <Skeleton height={64} style={{ marginVertical: 4 }} />
          <Skeleton height={64} style={{ marginVertical: 4 }} />
        </SkeletonGroup>
      ) : (
        <GroupedSection title={`Courses (${filtered.length})`}>
          {filtered.map(course => (
            <GroupedRow
              key={course.id}
              title={`${course.course_code} · ${course.title}`}
              subtitle={`${course.credits} cr · Seats: ${course.seat_limit ?? 60}${
                course.enforce_min_enrollment ? ' · Min enforced' : ''
              }${course.department_name ? ` · ${course.department_name}` : ''}`}
              rightElement={<Badge label={course.category} variant="primary" />}
              onPress={
                course.is_own_dept === false
                  ? undefined
                  : () => { setEditing(course); setSheetOpen(true); }
              }
              showChevron={course.is_own_dept !== false}
            />
          ))}
          {filtered.length === 0 ? (
            <GroupedRow title="No courses found for this semester" showChevron={false} />
          ) : null}
        </GroupedSection>
      )}

      <CourseEditorSheet
        visible={sheetOpen}
        initialSemester={semester}
        course={editing}
        onSaved={async () => {
          await freshRead(() => query.refetch());
        }}
        onClose={() => setSheetOpen(false)}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  segmented: { flex: 1, flexDirection: 'row', borderRadius: 12, padding: 3 },
  segment: { flex: 1, minHeight: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
});
