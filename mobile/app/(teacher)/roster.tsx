import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  ClassRosterResponseSchema,
  type ClassRosterResponse,
} from '../../src/api/schemas/faculty.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Input } from '../../src/components/common/Input';
import { Button } from '../../src/components/common/Button';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';

export default function TeacherRosterScreen() {
  const { courseId, deliveryId } = useLocalSearchParams<{ courseId?: string; deliveryId?: string }>();
  const { colors, typography } = useTheme();
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');

  const query = useQuery<ClassRosterResponse>({
    queryKey: ['faculty', 'roster', courseId, deliveryId],
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.FACULTY_ATTENDANCE}?course_id=${encodeURIComponent(courseId || '')}${deliveryId ? `&delivery_id=${encodeURIComponent(deliveryId)}` : ''}`,
        { schema: ClassRosterResponseSchema }
      ),
    enabled: !!courseId,
  });

  const pullRefresh = usePullToRefresh(
    () => freshRead(() => query.refetch()),
    query.isLoading || query.isRefetching
  );

  const departments = useMemo(
    () => Object.entries(query.data?.department_breakdown ?? {}).sort((a, b) => a[0].localeCompare(b[0])),
    [query.data]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (query.data?.students ?? []).filter(s => {
      if (deptFilter !== 'ALL' && s.department !== deptFilter) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        (s.register_number || '').toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q)
      );
    });
  }, [query.data, search, deptFilter]);

  const handleShare = async () => {
    if (!query.data) return;
    const header = `${query.data.course.course_code} — ${query.data.course.title} (${filtered.length} students)`;
    const lines = filtered.map(
      (s, i) => `${i + 1}. ${s.register_number || '—'} · ${s.full_name} (${s.department})`
    );
    await Share.share({ message: [header, '', ...lines].join('\n') });
  };

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      {query.isError ? (
        <ErrorView
          message={query.error instanceof Error ? query.error.message : 'Could not load class roster.'}
          onRetry={() => freshRead(() => query.refetch())}
        />
      ) : query.isLoading || !query.data ? (
        <SkeletonGroup>
          <Skeleton height={44} />
          <Skeleton height={60} style={{ marginTop: 10 }} />
          <Skeleton height={60} style={{ marginTop: 10 }} />
        </SkeletonGroup>
      ) : (
        <>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[typography.h2, { color: colors.textPrimary }]}>
                {query.data.course.course_code}
              </Text>
              <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
                {query.data.course.title} · {query.data.total_students} enrolled
              </Text>
            </View>
            <Button
              title="Share"
              variant="secondary"
              icon={<Ionicons name="share-outline" size={16} color={colors.textPrimary} />}
              onPress={() => { void handleShare(); }}
              style={{ minHeight: 40, paddingHorizontal: 12 }}
            />
          </View>

          <Input
            placeholder="Search name, register number, or department"
            value={search}
            onChangeText={setSearch}
            leftIcon="search-outline"
            autoCapitalize="none"
            autoCorrect={false}
          />

          {departments.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Pressable
                onPress={() => setDeptFilter('ALL')}
                style={[
                  styles.chip,
                  {
                    backgroundColor: deptFilter === 'ALL' ? colors.primaryDark : colors.card,
                    borderColor: deptFilter === 'ALL' ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: deptFilter === 'ALL' ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  All ({query.data.total_students})
                </Text>
              </Pressable>
              {departments.map(([dept, count]) => {
                const active = deptFilter === dept;
                return (
                  <Pressable
                    key={dept}
                    onPress={() => setDeptFilter(dept)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.primaryDark : colors.card,
                        borderColor: active ? colors.primaryDark : colors.border,
                      },
                    ]}
                  >
                    <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                      {dept} ({count})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          <GroupedSection title={`Students (${filtered.length})`}>
            {filtered.map(student => (
              <GroupedRow
                key={student.id}
                icon="person-outline"
                title={student.full_name}
                subtitle={`${student.register_number || 'No reg no.'} · ${student.department}`}
                showChevron={false}
              />
            ))}
            {filtered.length === 0 ? (
              <GroupedRow
                title="No matching students"
                subtitle="Try clearing your search or department filter"
                showChevron={false}
              />
            ) : null}
          </GroupedSection>
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  chips: { gap: 8, paddingBottom: 14 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
});
