import React from 'react';
import { Tabs } from 'expo-router';
import { useTabScreenOptions } from '../../src/hooks/useTabScreenOptions';
import { TabBarIcon } from '../../src/components/layout/TabBarIcon';

export default function HodLayout() {
  const screenOptions = useTabScreenOptions();

  return (
    <Tabs screenOptions={screenOptions}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          headerTitle: 'HOD Portal',
          tabBarLabel: 'Home',
          tabBarIcon: ({ color }) => <TabBarIcon name="home-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="attendance"
        options={{
          title: 'Attendance',
          headerTitle: 'Attendance & Roster',
          tabBarLabel: 'Attendance',
          tabBarIcon: ({ color }) => <TabBarIcon name="people-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="courses"
        options={{
          title: 'Courses',
          headerTitle: 'Department Courses',
          tabBarLabel: 'Courses',
          tabBarIcon: ({ color }) => <TabBarIcon name="book-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="exports"
        options={{
          title: 'Exports',
          headerTitle: 'Reports & Exports',
          tabBarLabel: 'Exports',
          tabBarIcon: ({ color }) => <TabBarIcon name="download-outline" color={color} />,
        }}
      />
    </Tabs>
  );
}
