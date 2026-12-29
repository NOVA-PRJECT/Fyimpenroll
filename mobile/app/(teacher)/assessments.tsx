import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  AssessmentAiResponseSchema,
  AssessmentSnapshotSchema,
  FacultyCoursesResponseSchema,
  type AssessmentAiResponse,
  type AssessmentSnapshot,
  type AssessmentStudent,
  type FacultyCoursesResponse,
} from '../../src/api/schemas/faculty.schema';
import { Button } from '../../src/components/common/Button';
import { Badge } from '../../src/components/common/Badge';
import { Input } from '../../src/components/common/Input';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import {
  AiPlanSheet,
  ComponentManagerSheet,
  StudentScoreSheet,
  type EditableComponent,
} from '../../src/components/teacher/AssessmentSheets';

export default function TeacherAssessmentsScreen() {
  const params = useLocalSearchParams<{ courseId?: string; deliveryId?: string }>();
  const { user } = useAuth();
  const { colors, typography } = useTheme();

  const [selected, setSelected] = useState<{ courseId: string; deliveryId: string; label: string } | null>(
    params.courseId && params.deliveryId
      ? { courseId: params.courseId, deliveryId: params.deliveryId, label: '' }
      : null
  );

  const coursesQuery = useQuery<FacultyCoursesResponse>({
    queryKey: ['faculty', 'courses', user?.id],
    queryFn: () => apiClient.get(API_ENDPOINTS.FACULTY_COURSES, { schema: FacultyCoursesResponseSchema }),
    enabled: !!user?.id,
  });

  const bookQuery = useQuery<AssessmentSnapshot>({
    queryKey: ['assessments', selected?.courseId, selected?.deliveryId],
    queryFn: () =>
      apiClient.post(
        API_ENDPOINTS.ASSESSMENTS(selected!.courseId, selected!.deliveryId),
        { action: 'load' },
        { schema: AssessmentSnapshotSchema }
      ),
    enabled: !!selected?.courseId && !!selected?.deliveryId,
    staleTime: 0,
  });

  const [components, setComponents] = useState<EditableComponent[]>([]);
  const [marksMap, setMarksMap] = useState<Map<string, number | null>>(new Map());
  const [dirtyMarkKeys, setDirtyMarkKeys] = useState<Set<string>>(new Set());
  const [dirtyComponents, setDirtyComponents] = useState(false);
  const [search, setSearch] = useState('');
  const [filterCompId, setFilterCompId] = useState<string>('ALL');
  const [compSheetOpen, setCompSheetOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<AssessmentStudent | null>(null);
  const [saving, setSaving] = useState(false);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<AssessmentAiResponse | null>(null);
  const [aiError, setAiError] = useState('');

  useEffect(() => {
    if (!bookQuery.data) return;
    setComponents(
      bookQuery.data.components.map(c => ({
        id: c.id,
        name: c.name,
        type: c.type,
        maximum_marks: c.maximum_marks,
        revision: c.revision,
        deleted: false,
      }))
    );
    const map = new Map<string, number | null>();
    for (const m of bookQuery.data.marks) {
      map.set(`${m.student_id}:${m.component_id}`, m.marks_obtained);
    }
    setMarksMap(map);
    setDirtyMarkKeys(new Set());
    setDirtyComponents(false);
  }, [bookQuery.data]);

  const activeComponents = useMemo(() => components.filter(c => !c.deleted), [components]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bookQuery.data?.students ?? []).filter(
      s =>
        !q ||
        s.full_name.toLowerCase().includes(q) ||
        (s.register_number || '').toLowerCase().includes(q)
    );
  }, [bookQuery.data, search]);

  const hasUnsaved = dirtyComponents || dirtyMarkKeys.size > 0;

  const handleSaveComponent = (comp: EditableComponent) => {
    setComponents(prev => {
      const idx = prev.findIndex(c => c.id === comp.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = comp;
        return next;
      }
      return [...prev, comp];
    });
    setDirtyComponents(true);
  };

  const handleDeleteComponent = (id: string) => {
    setComponents(prev =>
      prev
        .map(c => (c.id === id ? (c.revision === null ? null : { ...c, deleted: true }) : c))
        .filter((c): c is EditableComponent => !!c)
    );
    setDirtyComponents(true);
    if (filterCompId === id) setFilterCompId('ALL');
  };

  const handleApplyStudentMarks = (studentId: string, updates: Record<string, number | null>) => {
    setMarksMap(prev => {
      const next = new Map(prev);
      for (const [compId, val] of Object.entries(updates)) {
        next.set(`${studentId}:${compId}`, val);
      }
      return next;
    });
    setDirtyMarkKeys(prev => {
      const next = new Set(prev);
      for (const compId of Object.keys(updates)) next.add(`${studentId}:${compId}`);
      return next;
    });
  };

  const handleCommit = async () => {
    if (!selected || !hasUnsaved) return;
    setSaving(true);
    try {
      const activeIds = new Set(activeComponents.map(c => c.id));
      const changedMarks = [...dirtyMarkKeys]
        .map(key => {
          const [student_id, component_id] = key.split(':');
          if (!activeIds.has(component_id)) return null;
          return {
            component_id,
            student_id,
            marks_obtained: marksMap.get(key) ?? null,
          };
        })
        .filter((m): m is { component_id: string; student_id: string; marks_obtained: number | null } => !!m);

      const compPayload = components.map(c =>
        c.deleted
          ? { id: c.id, revision: c.revision ?? 0, deleted: true as const }
          : {
              id: c.id,
              name: c.name,
              type: c.type,
              maximum_marks: c.maximum_marks,
              revision: c.revision,
              deleted: false as const,
            }
      );

      await apiClient.post(API_ENDPOINTS.ASSESSMENTS(selected.courseId, selected.deliveryId), {
        action: 'batch',
        components: compPayload,
        marks: changedMarks,
      });
      await bookQuery.refetch();
      Alert.alert('Saved', 'Assessment mark book updated.');
    } catch (err) {
      Alert.alert(
        'Save failed',
        err instanceof Error ? err.message : 'The mark book changed. Reload and retry.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAiGenerate = async (prompt: string) => {
    if (!selected) return;
    setAiLoading(true);
    setAiError('');
    setAiResult(null);
    try {
      const res = await apiClient.post(
        API_ENDPOINTS.ASSESSMENTS(selected.courseId, selected.deliveryId),
        { action: 'generate', prompt },
        { schema: AssessmentAiResponseSchema }
      );
      setAiResult(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not calculate results.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleShareSummary = async () => {
    if (!bookQuery.data || activeComponents.length === 0) return;
    const cols = activeComponents.map(c => `${c.name} (/${c.maximum_marks})`).join(' | ');
    const lines = filteredStudents.map(s => {
      const scores = activeComponents
        .map(c => marksMap.get(`${s.id}:${c.id}`) ?? '—')
        .join(' | ');
      return `${s.register_number || '—'} · ${s.full_name}: ${scores}`;
    });
    await Share.share({ message: [selected?.label || 'Internal Assessments', cols, '', ...lines].join('\n') });
  };

  // Paper picker view
  if (!selected) {
    const assignable = (coursesQuery.data?.courses ?? []).filter(c => !!c.delivery_id);
    return (
      <SafeAreaView edges={['left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={[typography.h2, { color: colors.textPrimary }]}>Internal assessments</Text>
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2, marginBottom: 16 }]}>
            Choose an assigned paper to open its mobile mark book.
          </Text>
          {coursesQuery.isPending ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 24 }} />
          ) : coursesQuery.isError ? (
            <ErrorView
              message={coursesQuery.error instanceof Error ? coursesQuery.error.message : 'Could not load papers.'}
              onRetry={() => { void coursesQuery.refetch(); }}
            />
          ) : assignable.length === 0 ? (
            <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Ionicons name="stats-chart-outline" size={34} color={colors.textMuted} />
              <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 10 }]}>
                No assigned papers
              </Text>
            </View>
          ) : (
            <GroupedSection title="Your papers">
              {assignable.map(c => (
                <GroupedRow
                  key={c.delivery_id}
                  icon="stats-chart-outline"
                  title={`${c.course_code} · ${c.title}`}
                  subtitle={`Sem ${c.semester} · ${c.enrolled_count} students`}
                  onPress={() =>
                    setSelected({
                      courseId: c.id,
                      deliveryId: c.delivery_id!,
                      label: `${c.course_code} — ${c.title}`,
                    })
                  }
                />
              ))}
            </GroupedSection>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.topRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch paper"
            onPress={() => {
              if (hasUnsaved) {
                Alert.alert('Discard unsaved marks?', 'Switch papers without saving?', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Switch', style: 'destructive', onPress: () => setSelected(null) },
                ]);
              } else setSelected(null);
            }}
            style={[styles.toolChip, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Ionicons name="chevron-back" size={14} color={colors.primary} />
            <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>
              Papers
            </Text>
          </Pressable>
          <View style={styles.rightTools}>
            {bookQuery.data?.aiEnabled ? (
              <Pressable
                onPress={() => setAiSheetOpen(true)}
                style={[styles.toolChip, { backgroundColor: colors.card, borderColor: colors.primary }]}
              >
                <Ionicons name="sparkles-outline" size={14} color={colors.primary} />
                <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>AI</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => { void handleShareSummary(); }}
              style={[styles.toolChip, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Ionicons name="share-outline" size={14} color={colors.textPrimary} />
            </Pressable>
            <Pressable
              onPress={() => setCompSheetOpen(true)}
              style={[styles.toolChip, { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark }]}
            >
              <Ionicons name="options-outline" size={14} color="#FFFFFF" />
              <Text style={[typography.caption, { color: '#FFFFFF', fontWeight: '700' }]}>
                Columns
              </Text>
            </Pressable>
          </View>
        </View>

        {bookQuery.isPending ? (
          <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 40 }} />
        ) : bookQuery.isError ? (
          <ErrorView
            message={bookQuery.error instanceof Error ? bookQuery.error.message : 'Could not load mark book.'}
            onRetry={() => { void bookQuery.refetch(); }}
          />
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Pressable
                onPress={() => setFilterCompId('ALL')}
                style={[
                  styles.chip,
                  {
                    backgroundColor: filterCompId === 'ALL' ? colors.primaryDark : colors.card,
                    borderColor: filterCompId === 'ALL' ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: filterCompId === 'ALL' ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  All ({activeComponents.length})
                </Text>
              </Pressable>
              {activeComponents.map(c => {
                const active = filterCompId === c.id;
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => setFilterCompId(c.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.primaryDark : colors.card,
                        borderColor: active ? colors.primaryDark : colors.border,
                      },
                    ]}
                  >
                    <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                      {c.name} (/{c.maximum_marks})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Input
              placeholder="Search student or register number"
              value={search}
              onChangeText={setSearch}
              leftIcon="search-outline"
              autoCapitalize="none"
              autoCorrect={false}
            />

            {activeComponents.length === 0 ? (
              <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Ionicons name="add-circle-outline" size={32} color={colors.textMuted} />
                <Text style={[typography.h3, { color: colors.textPrimary, marginTop: 8 }]}>
                  No assessment columns yet
                </Text>
                <Button title="Add first column" onPress={() => setCompSheetOpen(true)} style={{ marginTop: 12 }} />
              </View>
            ) : (
              <GroupedSection title={`Students (${filteredStudents.length})`}>
                {filteredStudents.map(student => {
                  const shown = filterCompId === 'ALL'
                    ? activeComponents
                    : activeComponents.filter(c => c.id === filterCompId);
                  const scoreText = shown
                    .map(c => {
                      const v = marksMap.get(`${student.id}:${c.id}`);
                      return `${c.name}: ${v == null ? '—' : v}/${c.maximum_marks}`;
                    })
                    .join(' · ');
                  return (
                    <GroupedRow
                      key={student.id}
                      icon="person-outline"
                      title={student.full_name}
                      subtitle={`${student.register_number || '—'}\n${scoreText}`}
                      onPress={() => setEditingStudent(student)}
                    />
                  );
                })}
              </GroupedSection>
            )}
          </>
        )}
      </ScrollView>

      {hasUnsaved ? (
        <View style={[styles.stickyFooter, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
          <View style={styles.footerInfo}>
            <Badge label="Unsaved changes" variant="warning" />
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              {dirtyMarkKeys.size} mark{dirtyMarkKeys.size === 1 ? '' : 's'}
              {dirtyComponents ? ' · columns changed' : ''}
            </Text>
          </View>
          <Button
            title={saving ? 'Saving…' : 'Save changes'}
            loading={saving}
            onPress={() => { void handleCommit(); }}
          />
        </View>
      ) : null}

      <ComponentManagerSheet
        visible={compSheetOpen}
        components={components}
        onSaveComponent={handleSaveComponent}
        onDeleteComponent={handleDeleteComponent}
        onClose={() => setCompSheetOpen(false)}
      />

      <StudentScoreSheet
        student={editingStudent}
        components={components}
        values={
          editingStudent
            ? Object.fromEntries(
                activeComponents.map(c => [c.id, marksMap.get(`${editingStudent.id}:${c.id}`) ?? null])
              )
            : {}
        }
        onSave={handleApplyStudentMarks}
        onClose={() => setEditingStudent(null)}
      />

      <AiPlanSheet
        visible={aiSheetOpen}
        loading={aiLoading}
        result={aiResult}
        error={aiError}
        onGenerate={p => { void handleAiGenerate(p); }}
        onClose={() => setAiSheetOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { padding: 16, paddingBottom: 28 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  rightTools: { flexDirection: 'row', gap: 6 },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 34,
  },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  empty: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 32, alignItems: 'center' },
  stickyFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 10,
  },
  footerInfo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
