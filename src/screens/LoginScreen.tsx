import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../store/AuthContext';
import { AppLogo } from '../components/common/AppLogo';
import { Icon } from '../components/common/Icon';
import { typography } from '../theme/typography';
import { spacing, borderRadius, shadows } from '../theme/spacing';

const GoogleGLogo: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
    />
    <Path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
    />
    <Path
      fill="#FBBC05"
      d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
    />
    <Path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
    />
  </Svg>
);

export const LoginScreen: React.FC = () => {
  const { colors, isDark } = useTheme();
  const { loginWithGoogle, skipAuth } = useAuth();
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const topPadding = Math.max(
    insets.top,
    Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 20
  );

  const handleGoogleLogin = async () => {
    console.log('[GoogleAuth] Continue with Google button pressed');
    setErrorMessage(null);
    setLoading(true);
    try {
      const result = await loginWithGoogle();
      console.log('[GoogleAuth] loginWithGoogle result:', result);

      if (!result.success && !result.cancelled) {
        console.error('[GoogleAuth] Login failed:', result.error);
        setErrorMessage(result.error || 'Google Sign-In failed. Please try again.');
      } else if (result.cancelled) {
        console.log('[GoogleAuth] User cancelled Google Sign-In');
      } else {
        console.log('[GoogleAuth] Google Sign-In completed successfully');
      }
    } catch (err: any) {
      console.error('[GoogleAuth] Unexpected error in handleGoogleLogin:', err);
      setErrorMessage(err?.message || 'Google Sign-In failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topPadding + 24, paddingBottom: insets.bottom + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Branding & Logo Header */}
        <View style={styles.header}>
          <AppLogo size={84} showShadow />
          <Text style={[styles.brandTitle, { color: colors.text }]}>
            Leads Phone Book
          </Text>
          <Text style={[styles.brandSubtitle, { color: colors.textSecondary }]}>
            Sign in with Google to connect, manage leads, and call seamlessly.
          </Text>
        </View>

        {/* Error Alert Box */}
        {errorMessage ? (
          <View
            style={[
              styles.errorCard,
              {
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
                borderColor: '#EF4444',
              },
            ]}
          >
            <Icon name="info" size={18} color="#EF4444" />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {/* Google Sign-In Card */}
        <View style={[styles.card, { backgroundColor: colors.surface }, shadows.card]}>
          <TouchableOpacity
            style={[
              styles.googleButton,
              {
                backgroundColor: isDark ? '#1F2937' : '#FFFFFF',
                borderColor: isDark ? '#374151' : colors.border,
              },
              loading && styles.buttonDisabled,
            ]}
            onPress={handleGoogleLogin}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color={colors.primary} size="small" />
            ) : (
              <>
                <GoogleGLogo size={22} />
                <Text style={[styles.googleButtonText, { color: colors.text }]}>
                  Continue with Google
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Divider / Guest Option */}
        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: colors.divider }]} />
          <Text style={[styles.dividerText, { color: colors.textTertiary }]}>OR</Text>
          <View style={[styles.dividerLine, { backgroundColor: colors.divider }]} />
        </View>

        {/* Guest / Skip Option */}
        <TouchableOpacity
          style={[
            styles.guestButton,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
          onPress={skipAuth}
          disabled={loading}
          activeOpacity={0.7}
        >
          <Icon name="user" size={18} color={colors.primary} />
          <Text style={[styles.guestButtonText, { color: colors.text }]}>
            Continue as Guest / Skip
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    alignItems: 'stretch',
  },
  header: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  brandTitle: {
    ...typography.titleLarge,
    fontWeight: '800',
    fontSize: 26,
    marginTop: spacing.md,
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    ...typography.bodyMedium,
    textAlign: 'center',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  errorText: {
    ...typography.bodyMedium,
    color: '#EF4444',
    flex: 1,
    fontWeight: '500',
  },
  card: {
    borderRadius: borderRadius.xxl,
    padding: spacing.xl,
  },
  googleButton: {
    height: 54,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    elevation: 2,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  googleButtonText: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.xl,
    gap: spacing.md,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    ...typography.labelSmall,
    fontWeight: '700',
  },
  guestButton: {
    height: 50,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  guestButtonText: {
    ...typography.labelLarge,
    fontWeight: '600',
    fontSize: 14,
  },
});
