import React from 'react';
import {
  TouchableOpacity,
  Text,
  View,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Icon } from '../common/Icon';
import { useTheme } from '../../hooks/useTheme';
import { borderRadius, shadows } from '../../theme/spacing';

interface BigButtonProps {
  title: string;
  subtitle?: string;
  icon: string;
  color?: string;
  onPress: () => void;
  loading?: boolean;
  compact?: boolean;
}

export const BigButton: React.FC<BigButtonProps> = ({
  title,
  subtitle,
  icon,
  color,
  onPress,
  loading = false,
  compact = false,
}) => {
  const { colors } = useTheme();
  const accentColor = color || colors.primary;

  return (
    <TouchableOpacity
      style={[
        styles.btn,
        compact && styles.compactBtn,
        shadows.subtle,
        {
          borderColor: colors.border,
          backgroundColor: colors.surface,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.78}
      disabled={loading}
    >
      <View style={[styles.iconWrap, { backgroundColor: `${accentColor}18` }]}>
        {loading ? (
          <ActivityIndicator size="small" color={accentColor} />
        ) : (
          <Icon name={icon} size={compact ? 20 : 24} color={accentColor} strokeWidth={2.2} />
        )}
      </View>
      <View style={styles.textCol}>
        <Text
          style={[styles.title, compact && styles.compactTitle, { color: colors.text }]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    gap: 12,
  },
  compactBtn: {
    padding: 10,
    borderRadius: borderRadius.md,
    gap: 10,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  compactTitle: {
    fontSize: 13.5,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
});
