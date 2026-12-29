import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from './src/components/Button';
import { Avatar, Skeleton } from './src/components/ListRow';
import { ToastProvider } from './src/components/Toast';
import { spacing, typography, type ThemeColors } from './src/constants/theme';
import { AppDataProvider, useAppData } from './src/context/AppDataContext';
import { ThemeProvider, useTheme, useThemedStyles } from './src/context/ThemeContext';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { RenewalsScreen } from './src/screens/RenewalsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { TransactionsScreen } from './src/screens/TransactionsScreen';
import { VaultScreen } from './src/screens/VaultScreen';
import { promptBiometricAuth } from './src/services/biometricService';

const Tab = createBottomTabNavigator();

function AppShell() {
  const { loading, error, prefs, household, members } = useAppData();
  const { colors, scheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [hasUnlockedThisSession, setHasUnlockedThisSession] = useState(false);
  const promptedRef = useRef(false);

  const isLocked = !loading && prefs.biometric_lock_enabled && !hasUnlockedThisSession;

  useEffect(() => {
    if (!isLocked || promptedRef.current) return;
    promptedRef.current = true;
    void promptBiometricAuth('Unlock Khazanix').then((res) => {
      if (res.success) setHasUnlockedThisSession(true);
    });
  }, [isLocked]);

  const navigationTheme = useMemo(() => {
    const base = scheme === 'light' ? DefaultTheme : DarkTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
        primary: colors.primary,
      },
    };
  }, [colors, scheme]);

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.centerTitle}>Khazanix</Text>
        <Skeleton height={72} label="Loading your household records" />
        <Skeleton height={120} label="Loading" />
        <Text style={styles.centerText}>Loading your household records...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={38} color={colors.danger} />
        <Text style={styles.centerTitle}>Something went wrong</Text>
        <Text style={styles.centerText}>
          Khazanix could not open the records stored on this device.
        </Text>
        <Text style={styles.detailText}>Details: {error}</Text>
      </View>
    );
  }

  if (isLocked) {
    return (
      <View style={styles.center}>
        <Ionicons name="lock-closed-outline" size={44} color={colors.primary} />
        <Text style={styles.centerTitle}>{household?.name ?? 'Khazanix'} is locked</Text>
        <View style={styles.memberRow}>
          {members.map((member) => (
            <Avatar key={member.id} name={member.display_name} memberKey={member.member_key} />
          ))}
        </View>
        <Text style={styles.centerText}>Unlock to see your family finance records.</Text>
        <Button
          label="Unlock"
          icon="lock-open-outline"
          accessibilityLabel="Unlock Khazanix"
          onPress={() => {
            void promptBiometricAuth('Unlock Khazanix').then((res) => {
              if (res.success) setHasUnlockedThisSession(true);
            });
          }}
        />
      </View>
    );
  }

  return (
    <NavigationContainer theme={navigationTheme}>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
            borderTopWidth: 1,
            height: 56 + insets.bottom,
            paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
            paddingTop: 6,
          },
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
          tabBarIcon: ({ color, size, focused }) => {
            let iconName: keyof typeof Ionicons.glyphMap = 'home-outline';
            if (route.name === 'Dashboard') {
              iconName = focused ? 'pie-chart' : 'pie-chart-outline';
            } else if (route.name === 'Ledger') {
              iconName = focused ? 'list' : 'list-outline';
            } else if (route.name === 'Renewals') {
              iconName = focused ? 'calendar' : 'calendar-outline';
            } else if (route.name === 'Vault') {
              iconName = focused ? 'folder-open' : 'folder-open-outline';
            } else if (route.name === 'Settings') {
              iconName = focused ? 'settings' : 'settings-outline';
            }
            return <Ionicons name={iconName} size={size} color={color} />;
          },
        })}
      >
        <Tab.Screen name="Dashboard" component={DashboardScreen} />
        <Tab.Screen name="Ledger" component={TransactionsScreen} />
        <Tab.Screen name="Renewals" component={RenewalsScreen} />
        <Tab.Screen name="Vault" component={VaultScreen} />
        <Tab.Screen name="Settings" component={SettingsScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

function ThemedRoot() {
  const { scheme } = useTheme();
  return (
    <ToastProvider>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <AppShell />
    </ToastProvider>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppDataProvider>
        <ThemeProvider>
          <ThemedRoot />
        </ThemeProvider>
      </AppDataProvider>
    </SafeAreaProvider>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    center: {
      flex: 1,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
      gap: spacing.md,
      width: '100%',
    },
    centerTitle: { ...typography.title, color: colors.text, textAlign: 'center' },
    centerText: { ...typography.body, color: colors.textMuted, textAlign: 'center' },
    detailText: { ...typography.caption, color: colors.textMuted, textAlign: 'center' },
    memberRow: { flexDirection: 'row', gap: spacing.sm },
  });
