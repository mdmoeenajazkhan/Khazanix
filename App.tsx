import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from './src/components/Button';
import { Avatar, Skeleton } from './src/components/ListRow';
import { QuickAddModal } from './src/components/QuickAddModal';
import { BottomSheet } from './src/components/Screen';
import { ToastProvider } from './src/components/Toast';
import { MIN_TOUCH_TARGET, radius, spacing, typography, type ThemeColors } from './src/constants/theme';
import { AppDataProvider, useAppData } from './src/context/AppDataContext';
import { ThemeProvider, useTheme, useThemedStyles } from './src/context/ThemeContext';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { RenewalsScreen } from './src/screens/RenewalsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { TransactionsScreen } from './src/screens/TransactionsScreen';
import { VaultScreen } from './src/screens/VaultScreen';
import { getBiometricStatus, promptBiometricAuth } from './src/services/biometricService';
import { overdueRenewalCount } from './src/utils/finance';

const Tab = createBottomTabNavigator();

export interface LedgerCategoryFilter {
  categoryId: string;
  categoryName: string;
}

const TAB_ICONS: Record<string, { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  Ledger: { active: 'list', inactive: 'list-outline' },
  Renewals: { active: 'calendar', inactive: 'calendar-outline' },
  Vault: { active: 'folder-open', inactive: 'folder-open-outline' },
};

/**
 * Centre-+ tab bar (UI-2, decision D3): Home / Ledger / + / Renewals / Vault.
 * The + opens Quick Add in one tap from every tab; long-press offers
 * Add Renewal / Add to Vault. Settings lives behind the header avatar.
 */
function CentrePlusTabBar({
  state,
  navigation,
  onQuickAdd,
  onLongPressAdd,
  overdueCount,
}: BottomTabBarProps & {
  onQuickAdd: () => void;
  onLongPressAdd: () => void;
  overdueCount: number;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();

  const renderTab = (routeName: string) => {
    const index = state.routes.findIndex((r) => r.name === routeName);
    const focused = state.index === index;
    const icons = TAB_ICONS[routeName];
    const showBadge = routeName === 'Renewals' && overdueCount > 0;
    return (
      <Pressable
        key={routeName}
        accessibilityRole="tab"
        accessibilityLabel={
          showBadge ? `${routeName}, ${overdueCount} overdue` : routeName
        }
        accessibilityState={{ selected: focused }}
        onPress={() => navigation.navigate(routeName)}
        style={({ pressed }) => [styles.tabItem, pressed && styles.pressed]}
      >
        <View>
          <Ionicons
            name={focused ? icons.active : icons.inactive}
            size={24}
            color={focused ? colors.primary : colors.textMuted}
          />
          {showBadge ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{overdueCount > 9 ? '9+' : overdueCount}</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.tabLabel, focused && styles.tabLabelActive]}>{routeName}</Text>
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.tabBar,
        { paddingBottom: insets.bottom > 0 ? insets.bottom : spacing.sm },
      ]}
    >
      {renderTab('Home')}
      {renderTab('Ledger')}
      <View style={styles.centreWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add entry"
          accessibilityHint="Opens Quick Add. Long-press for renewal or vault options."
          onPress={onQuickAdd}
          onLongPress={onLongPressAdd}
          delayLongPress={350}
          style={({ pressed }) => [styles.centreButton, pressed && styles.pressed]}
        >
          <Ionicons name="add" size={30} color={colors.onPrimary} />
        </Pressable>
        <Text style={styles.tabLabel}>Add</Text>
      </View>
      {renderTab('Renewals')}
      {renderTab('Vault')}
    </View>
  );
}

function AppShell() {
  const { loading, error, prefs, household, members, renewals, scope, refresh, isArchivedWorkspace } = useAppData();
  const { colors, scheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [hasUnlockedThisSession, setHasUnlockedThisSession] = useState(false);
  const promptedRef = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Device Biometrics');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [renewalAddToken, setRenewalAddToken] = useState(0);
  const [vaultAddToken, setVaultAddToken] = useState(0);
  const [ledgerCategoryFilter, setLedgerCategoryFilter] =
    useState<LedgerCategoryFilter | null>(null);
  const navigationRef = useRef<{ navigate: (name: string) => void } | null>(null);

  const isLocked = !loading && prefs.biometric_lock_enabled && !hasUnlockedThisSession;
  const overdueCount = useMemo(() => overdueRenewalCount(renewals, new Date(), scope), [renewals, scope]);

  useEffect(() => {
    if (!isLocked) return;
    let active = true;
    void getBiometricStatus().then((status) => {
      if (active) setBiometricLabel(status.label);
    });
    return () => {
      active = false;
    };
  }, [isLocked]);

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

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const openQuickAdd = useCallback(() => setQuickAddOpen(true), []);
  const openLedgerCategory = useCallback((categoryId: string, categoryName: string) => {
    setLedgerCategoryFilter({ categoryId, categoryName });
    navigationRef.current?.navigate('Ledger');
  }, []);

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
        <Button
          label="Try again"
          icon="refresh-outline"
          accessibilityLabel="Retry loading your records"
          onPress={() => void refresh()}
        />
      </View>
    );
  }

  // UI-4/D4: first-run onboarding. Existing installs are marked onboarded
  // during initialize(), so they never see this gate.
  if (!prefs.has_completed_onboarding) {
    return <OnboardingScreen />;
  }

  if (isLocked) {
    return (
      <View style={styles.center}>
        <Ionicons name="lock-closed-outline" size={44} color={colors.primary} />
        <Text style={styles.centerTitle}>{household?.name ?? 'Khazanix'} is locked</Text>
        <View style={styles.memberRow}>
          {members.map((member) => (
            <View key={member.id} style={styles.memberWrap}>
              <Avatar name={member.display_name} color={member.color} />
              <Text style={styles.memberName}>{member.display_name}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.centerText}>
          Unlock with {biometricLabel} to see your family finance records.
        </Text>
        <Button
          label={`Unlock with ${biometricLabel}`}
          icon="lock-open-outline"
          accessibilityLabel={`Unlock Khazanix with ${biometricLabel}`}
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
    <View style={styles.flex}>
      <NavigationContainer
        theme={navigationTheme}
        ref={(ref) => {
          navigationRef.current = ref as { navigate: (name: string) => void } | null;
        }}
      >
        <Tab.Navigator
          screenOptions={{ headerShown: false }}
          tabBar={(props) => (
            <CentrePlusTabBar
              {...props}
              onQuickAdd={openQuickAdd}
              onLongPressAdd={() => setAddMenuOpen(true)}
              overdueCount={overdueCount}
            />
          )}
        >
          <Tab.Screen name="Home">
            {() => (
              <DashboardScreen
                onOpenSettings={openSettings}
                onQuickAdd={openQuickAdd}
                onOpenLedgerCategory={openLedgerCategory}
              />
            )}
          </Tab.Screen>
          <Tab.Screen name="Ledger">
            {() => (
              <TransactionsScreen
                onOpenSettings={openSettings}
                onQuickAdd={openQuickAdd}
                categoryFilter={ledgerCategoryFilter}
                onClearCategoryFilter={() => setLedgerCategoryFilter(null)}
              />
            )}
          </Tab.Screen>
          <Tab.Screen name="Renewals">
            {() => (
              <RenewalsScreen
                onOpenSettings={openSettings}
                addRequestToken={renewalAddToken}
                onAddRequestHandled={() => setRenewalAddToken(0)}
              />
            )}
          </Tab.Screen>
          <Tab.Screen name="Vault">
            {() => (
              <VaultScreen
                onOpenSettings={openSettings}
                addRequestToken={vaultAddToken}
                onAddRequestHandled={() => setVaultAddToken(0)}
              />
            )}
          </Tab.Screen>
        </Tab.Navigator>
      </NavigationContainer>

      {settingsOpen ? (
        <View style={styles.settingsOverlay}>
          <SettingsScreen onBack={() => setSettingsOpen(false)} />
        </View>
      ) : null}

      <QuickAddModal visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />

      <BottomSheet visible={addMenuOpen} title="Add" onClose={() => setAddMenuOpen(false)}>
        {isArchivedWorkspace ? (
          <Text style={styles.centerText}>
            {household?.name} is archived and read-only. Switch workspace or restore it
            in Settings to add records.
          </Text>
        ) : null}
        <Button
          label="Add entry"
          disabled={isArchivedWorkspace}
          icon="receipt-outline"
          accessibilityLabel="Add income or expense entry"
          onPress={() => {
            setAddMenuOpen(false);
            setQuickAddOpen(true);
          }}
        />
        <Button
          label="Add renewal"
          disabled={isArchivedWorkspace}
          icon="calendar-outline"
          variant="secondary"
          accessibilityLabel="Add a renewal or annual bill"
          onPress={() => {
            setAddMenuOpen(false);
            navigationRef.current?.navigate('Renewals');
            setRenewalAddToken((token) => token + 1);
          }}
        />
        <Button
          label="Add to Vault"
          disabled={isArchivedWorkspace}
          icon="folder-open-outline"
          variant="secondary"
          accessibilityLabel="Add a document to the Vault"
          onPress={() => {
            setAddMenuOpen(false);
            navigationRef.current?.navigate('Vault');
            setVaultAddToken((token) => token + 1);
          }}
        />
      </BottomSheet>
    </View>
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
    flex: { flex: 1, backgroundColor: colors.background },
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
    memberRow: { flexDirection: 'row', gap: spacing.md },
    memberWrap: { alignItems: 'center', gap: spacing.xs },
    memberName: { ...typography.caption, color: colors.textMuted },
    settingsOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: colors.background,
    },
    tabBar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      backgroundColor: colors.surface,
      borderTopColor: colors.border,
      borderTopWidth: 1,
      paddingTop: spacing.xs,
      paddingHorizontal: spacing.sm,
    },
    tabItem: {
      flex: 1,
      minHeight: MIN_TOUCH_TARGET + 8,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    tabLabel: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
    tabLabelActive: { color: colors.primary },
    centreWrap: { flex: 1, alignItems: 'center', gap: 2 },
    centreButton: {
      width: 56,
      height: 56,
      borderRadius: radius.pill,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: -22,
      borderWidth: 3,
      borderColor: colors.background,
    },
    badge: {
      position: 'absolute',
      top: -5,
      right: -10,
      minWidth: 18,
      height: 18,
      borderRadius: radius.pill,
      backgroundColor: colors.danger,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    badgeText: { ...typography.caption, color: colors.white, fontWeight: '700', fontSize: 12 },
    pressed: { opacity: 0.7 },
  });
