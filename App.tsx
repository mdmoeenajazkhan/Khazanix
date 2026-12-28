import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { theme } from './src/constants/theme';
import { AppDataProvider, useAppData } from './src/context/AppDataContext';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { RenewalsScreen } from './src/screens/RenewalsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { TransactionsScreen } from './src/screens/TransactionsScreen';
import { VaultScreen } from './src/screens/VaultScreen';
import { promptBiometricAuth } from './src/services/biometricService';

const Tab = createBottomTabNavigator();

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: theme.colors.background,
    card: theme.colors.surface,
    text: theme.colors.text,
    border: theme.colors.border,
    primary: theme.colors.primary,
  },
};

function AppShell() {
  const { loading, error, prefs } = useAppData();
  const [hasUnlockedThisSession, setHasUnlockedThisSession] = useState(false);
  const promptedRef = useRef(false);

  const isLocked = !loading && prefs.biometric_lock_enabled && !hasUnlockedThisSession;

  useEffect(() => {
    if (!isLocked || promptedRef.current) return;
    promptedRef.current = true;
    void promptBiometricAuth('Unlock Khazanix').then((res) => {
      if (res.success) {
        setHasUnlockedThisSession(true);
      }
    });
  }, [isLocked]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={styles.centerText}>Loading Khazanix...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={38} color={theme.colors.danger} />
        <Text style={styles.errorTitle}>Database Error</Text>
        <Text style={styles.centerText}>{error}</Text>
      </View>
    );
  }

  if (isLocked) {
    return (
      <View style={styles.center}>
        <Ionicons name="lock-closed-outline" size={44} color={theme.colors.primary} />
        <Text style={styles.errorTitle}>Khazanix is Locked</Text>
        <Text style={styles.centerText}>Authenticate to access your family finance records.</Text>
        <Pressable
          style={styles.unlockBtn}
          onPress={() => {
            void promptBiometricAuth('Unlock Khazanix').then((res) => {
              if (res.success) setHasUnlockedThisSession(true);
            });
          }}
        >
          <Text style={styles.unlockBtnText}>Unlock Now</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <NavigationContainer theme={navigationTheme}>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: theme.colors.surface,
            borderTopColor: theme.colors.border,
            borderTopWidth: 1,
            height: 62,
            paddingBottom: 8,
            paddingTop: 6,
          },
          tabBarActiveTintColor: theme.colors.primary,
          tabBarInactiveTintColor: theme.colors.textMuted,
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: '600',
          },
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

export default function App() {
  return (
    <SafeAreaProvider>
      <AppDataProvider>
        <StatusBar style="light" />
        <AppShell />
      </AppDataProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: theme.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
    gap: theme.spacing.md,
  },
  centerText: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.sm,
    textAlign: 'center',
  },
  errorTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '700',
  },
  unlockBtn: {
    backgroundColor: theme.colors.primary,
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: 12,
    borderRadius: theme.radius.pill,
    marginTop: 6,
  },
  unlockBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
});
