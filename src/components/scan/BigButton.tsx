import React from 'react';
import {
  TouchableOpacity,
  Text,
  View,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Icon } from '../common/Icon';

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
  color = '#0F766E',
  onPress,
  loading = false,
  compact = false,
}) => {
  return (
    <TouchableOpacity
      style={[
        styles.btn,
        compact && styles.compactBtn,
        { borderColor: `${color}30`, backgroundColor: '#FFFFFF' },
      ]}
      onPress={onPress}
      activeOpacity={0.78}
      disabled={loading}
    >
      <View style={[styles.iconWrap, { backgroundColor: `${color}15` }]}>
        {loading ? (
          <ActivityIndicator size="small" color={color} />
        ) : (
          <Icon name={icon} size={compact ? 20 : 24} color={color} strokeWidth={2.2} />
        )}
      </View>
      <View style={styles.textCol}>
        <Text style={[styles.title, compact && styles.compactTitle]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={2}>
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
    borderRadius: 16,
    borderWidth: 1.5,
    gap: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  compactBtn: {
    padding: 10,
    borderRadius: 12,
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
    color: '#0F172A',
  },
  compactTitle: {
    fontSize: 13.5,
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 16,
  },
});
