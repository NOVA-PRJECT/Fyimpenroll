import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { HOD_COURSE_CATEGORIES } from '@fyimp/contracts';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { HodCourse } from '../../api/schemas/hod.schema';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { ActionSheetModal } from '../native/ActionSheetModal';
import { GroupedRow, GroupedSection } from '../native/GroupedList';

interface CourseEditorSheetProps {
  visible: boolean;
  initialSemester: number;
  course: HodCourse | null; // null = create mode
  onSaved: () => Promise<void> | void;
  onClose: () => void;
}

export const CourseEditorSheet: React.FC<CourseEditorSheetProps> = ({
  visible,
  initialSemester,
  course,
  onSaved,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [courseCode, setCourseCode] = useState('');
  const [title, setTitle] = useState('');
  const [semester, setSemester] = useState(String(initialSemester));
  const [credits, setCredits] = useState('4');
  const [category, setCategory] = useState<string>('DSC');
  const [seatLimit, setSeatLimit] = useState('60');
  const [theoryHours, setTheoryHours] = useState('4');
  const [practicalHours, setPracticalHours] = useState('0');
  const [enforceMin, setEnforceMin] = useState(true);
  const [prereqs, setPrereqs] = useState<string[]>([]);
  const [prereqDraft, setPrereqDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    if (course) {
      setCourseCode(course.course_code);
      setTitle(course.title);
      setSemester(String(course.semester));
      setCredits(String(course.credits));
      setCategory(course.category || 'DSC');
      setSeatLimit(String(course.seat_limit ?? 60));
      setTheoryHours(String(course.theory_hours_per_week ?? 0));
      setPracticalHours(String(course.practical_hours_per_week ?? 0));
      setEnforceMin(course.enforce_min_enrollment ?? false);
      setPrereqs(course.prerequisites ?? []);
    } else {
      setCourseCode('');
      setTitle('');
      setSemester(String(initialSemester));
      setCredits('4');
      setCategory('DSC');
      setSeatLimit('60');
      setTheoryHours('4');
      setPracticalHours('0');
      setEnforceMin(true);
      setPrereqs([]);
    }
    setPrereqDraft('');
    setError('');
  }, [visible, course, initialSemester]);

  const handleSave = async () => {
    const sem = Number(semester);
    const cred = Number(credits);
    const seats = Number(seatLimit);
    const theory = Number(theoryHours || '0');
    const practical = Number(practicalHours || '0');

    if (!courseCode.trim() || !title.trim()) {
      setError('Enter both course code and title.');
      return;
    }
    if (!Number.isInteger(sem) || sem < 1 || sem > 10) {
      setError('Semester must be between 1 and 10.');
      return;
    }
    if (!Number.isInteger(cred) || cred < 1 || cred > 10) {
      setError('Credits must be between 1 and 10.');
      return;
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 500) {
      setError('Seat limit must be between 1 and 500.');
      return;
    }

    const payload = {
      ...(course ? { id: course.id } : {}),
      course_code: courseCode.trim().toUpperCase(),
      title: title.trim(),
      semester: sem,
      credits: cred,
      category,
      seat_limit: seats,
      theory_hours_per_week: theory,
      practical_hours_per_week: practical,
      enforce_min_enrollment: enforceMin,
      prerequisites: prereqs,
    };

    setSaving(true);
    setError('');
    try {
      if (course) {
        await apiClient.put(API_ENDPOINTS.HOD_COURSES, payload);
      } else {
        await apiClient.post(API_ENDPOINTS.HOD_COURSES, payload);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save course.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!course) return;
    Alert.alert(
      'Delete course?',
      `Delete ${course.course_code} — ${course.title}? This cannot be undone if unused.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setSaving(true);
            setError('');
            void apiClient
              .delete(API_ENDPOINTS.HOD_COURSES, {
                body: JSON.stringify({ course_id: course.id }),
              })
              .then(async () => {
                await onSaved();
                onClose();
              })
              .catch(err => setError(err instanceof Error ? err.message : 'Could not delete course.'))
              .finally(() => setSaving(false));
          },
        },
      ]
    );
  };

  return (
    <ActionSheetModal
      visible={visible}
      title={course ? `Edit ${course.course_code}` : 'New course'}
      subtitle="Department catalogue"
      onClose={() => !saving && onClose()}
      footer={
        <View style={{ gap: 8 }}>
          <Button
            title={saving ? 'Saving…' : course ? 'Save changes' : 'Create course'}
            loading={saving}
            onPress={() => { void handleSave(); }}
          />
          {course ? (
            <Button
              title="Delete course"
              variant="danger"
              disabled={saving}
              onPress={confirmDelete}
            />
          ) : null}
        </View>
      }
    >
      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}

      <Input
        label="Course code"
        placeholder="e.g., KU1DSCIT101"
        value={courseCode}
        onChangeText={t => { setCourseCode(t.toUpperCase()); setError(''); }}
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Input
        label="Title"
        placeholder="Course title"
        value={title}
        onChangeText={t => { setTitle(t); setError(''); }}
      />

      <Text style={[typography.bodySmall, { color: colors.textSecondary, marginBottom: 6 }]}>
        Category
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {HOD_COURSE_CATEGORIES.map(cat => {
          const active = category === cat;
          return (
            <Pressable
              key={cat}
              onPress={() => setCategory(cat)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primaryDark : colors.card,
                  borderColor: active ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                {cat}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.row2}>
        <View style={{ flex: 1 }}>
          <Input
            label="Semester (1–10)"
            value={semester}
            onChangeText={t => setSemester(t.replace(/[^\d]/g, ''))}
            keyboardType="number-pad"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            label="Credits (1–10)"
            value={credits}
            onChangeText={t => setCredits(t.replace(/[^\d]/g, ''))}
            keyboardType="number-pad"
          />
        </View>
      </View>

      <View style={styles.row2}>
        <View style={{ flex: 1 }}>
          <Input
            label="Theory hrs/wk"
            value={theoryHours}
            onChangeText={t => setTheoryHours(t.replace(/[^\d]/g, ''))}
            keyboardType="number-pad"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            label="Practical hrs/wk"
            value={practicalHours}
            onChangeText={t => setPracticalHours(t.replace(/[^\d]/g, ''))}
            keyboardType="number-pad"
          />
        </View>
      </View>

      <Input
        label="Seat limit (1–500)"
        value={seatLimit}
        onChangeText={t => setSeatLimit(t.replace(/[^\d]/g, ''))}
        keyboardType="number-pad"
      />

      <GroupedSection>
        <GroupedRow
          icon="people-outline"
          title="Enforce minimum enrollment"
          subtitle="Cancel during allocation if below minimum threshold"
          showChevron={false}
          rightElement={
            <Switch
              value={enforceMin}
              onValueChange={setEnforceMin}
              accessibilityLabel="Enforce minimum enrollment"
            />
          }
        />
      </GroupedSection>

      <Text style={[typography.bodySmall, { color: colors.textSecondary, marginBottom: 6 }]}>
        Prerequisite points ({prereqs.length}/20)
      </Text>
      <View style={styles.prereqAdd}>
        <View style={{ flex: 1 }}>
          <Input
            placeholder="Add prerequisite guidance"
            value={prereqDraft}
            onChangeText={setPrereqDraft}
          />
        </View>
        <Button
          title="Add"
          variant="secondary"
          disabled={!prereqDraft.trim() || prereqs.length >= 20}
          onPress={() => {
            setPrereqs(prev => [...prev, prereqDraft.trim()]);
            setPrereqDraft('');
          }}
          style={{ minHeight: 52, paddingHorizontal: 14 }}
        />
      </View>
      {prereqs.map((pt, idx) => (
        <View key={`${idx}-${pt}`} style={[styles.prereqRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Text style={[typography.caption, { color: colors.textPrimary, flex: 1 }]}>• {pt}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove prerequisite"
            onPress={() => setPrereqs(prev => prev.filter((_, i) => i !== idx))}
            hitSlop={6}
          >
            <Ionicons name="close-circle" size={18} color={colors.danger} />
          </Pressable>
        </View>
      ))}
    </ActionSheetModal>
  );
};

const styles = StyleSheet.create({
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 12 },
  chips: { gap: 8, paddingBottom: 14 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  row2: { flexDirection: 'row', gap: 10 },
  prereqAdd: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  prereqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6,
  },
});
