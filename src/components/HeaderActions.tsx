import { Pressable, StyleSheet, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { Avatar } from './ListRow';

/**
 * Household avatar in every tab header (UI-2, decision D3): Settings lives
 * behind it instead of occupying a tab. Shows both members' initials.
 */
export function SettingsAvatarButton({ onPress }: { onPress: () => void }) {
  const { household, members } = useAppData();
  const label = household?.name ?? 'Household';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Settings for ${label}`}
      accessibilityHint="Opens household settings"
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      {members.slice(0, 2).map((member, index) => (
        <View key={member.id} style={index > 0 ? styles.overlap : undefined}>
          <Avatar
            name={member.display_name}
            memberKey={member.member_key}
            size={index === 0 ? 38 : 30}
          />
        </View>
      ))}
      {members.length === 0 ? <Avatar name={label} size={38} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  overlap: { marginLeft: -12, marginTop: 10 },
});
