import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signOut as firebaseSignOut,
} from '@react-native-firebase/auth';
import {
  GoogleSignin,
  isCancelledResponse,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from '../config/googleAuth';
import { apiClient } from './api/apiClient';
import { StorageService } from './storageService';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role?: string;
  avatarUrl?: string;
}

const GUEST_PROFILE_KEY = '@contact_app_guest_profile';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let isGoogleConfigured = false;

export const isValidEmailFormat = (email: string): boolean => {
  return EMAIL_REGEX.test(email.trim().toLowerCase());
};

const formatNameFromEmail = (email: string): string => {
  const prefix = email.split('@')[0] || 'User';
  return (
    prefix
      .replace(/[._-]+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') || 'User'
  );
};

export class AuthService {
  private static async persistSession(
    user: AuthUser,
    accessToken: string,
    refreshToken = ''
  ): Promise<void> {
    await apiClient.setTokens(accessToken, refreshToken);
    await apiClient.setUserData(user);
    await StorageService.saveAuthUser(user);
  }

  private static ensureGoogleConfigured(): void {
    const webClientId = GOOGLE_WEB_CLIENT_ID.trim();
    if (!webClientId) {
      throw new Error(
        'Google Sign-In is not configured yet. Please add GOOGLE_WEB_CLIENT_ID in src/config/googleAuth.ts.'
      );
    }

    if (!isGoogleConfigured) {
      GoogleSignin.configure({
        webClientId,
        ...(GOOGLE_IOS_CLIENT_ID.trim()
          ? { iosClientId: GOOGLE_IOS_CLIENT_ID.trim() }
          : {}),
        offlineAccess: false,
      });
      isGoogleConfigured = true;
    }
  }

  /**
   * Sign in with Google via Firebase Authentication and verify with POST /api/auth/google.
   * Fails cleanly if the backend server is unreachable (no local-session fallback).
   */
  static async loginWithGoogle(): Promise<
    | { cancelled: true }
    | { cancelled: false; user: AuthUser; accessToken: string }
  > {
    this.ensureGoogleConfigured();

    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();

      if (isCancelledResponse(response)) {
        return { cancelled: true };
      }

      if (!isSuccessResponse(response)) {
        throw new Error('Google Sign-In did not complete. Please try again.');
      }

      const { idToken: googleIdToken, user: googleUser } = response.data;
      if (!googleIdToken) {
        throw new Error(
          'Could not retrieve Google ID token. Please verify your Google Web Client ID configuration.'
        );
      }

      const firebaseAuth = getAuth();
      const googleCredential = GoogleAuthProvider.credential(googleIdToken);
      const userCredential = await signInWithCredential(firebaseAuth, googleCredential);
      const firebaseIdToken = await userCredential.user.getIdToken();

      const normalizedEmail = (
        userCredential.user.email || googleUser.email
      )
        .trim()
        .toLowerCase();
      const displayName =
        userCredential.user.displayName?.trim() ||
        googleUser.name?.trim() ||
        formatNameFromEmail(normalizedEmail);
      const photoUrl =
        userCredential.user.photoURL || googleUser.photo || undefined;

      try {
        const backendRes: any = await apiClient.googleLogin(
          firebaseIdToken,
          undefined,
          { timeoutMs: 12000 }
        );

        const resData = backendRes?.data || backendRes;
        const baseUser: AuthUser = resData?.user || {
          id: resData?.id || userCredential.user.uid,
          name: displayName,
          email: normalizedEmail,
          avatarUrl: photoUrl,
          role: resData?.role || 'BUSINESS_OWNER',
        };

        const user: AuthUser = {
          ...baseUser,
          avatarUrl: baseUser.avatarUrl || photoUrl || undefined,
        };

        const accessToken = resData?.accessToken || resData?.token;
        if (!accessToken) {
          throw new Error('Authentication succeeded but no access token was returned.');
        }
        const refreshToken = resData?.refreshToken || '';

        await this.persistSession(user, accessToken, refreshToken);
        return { cancelled: false, user, accessToken };
      } catch (backendErr: any) {
        // Clear temporary Firebase/Google sign-in when backend verification cannot complete
        await firebaseSignOut(firebaseAuth).catch(() => undefined);
        await GoogleSignin.signOut().catch(() => undefined);

        if (backendErr?.isHttpError || backendErr?.isTimeout) {
          throw backendErr;
        }
        throw new Error(
          'Unable to reach the server. Please check your internet connection and try again.'
        );
      }
    } catch (error: any) {
      if (isErrorWithCode(error)) {
        if (error.code === statusCodes.SIGN_IN_CANCELLED) {
          return { cancelled: true };
        }
        if (error.code === statusCodes.IN_PROGRESS) {
          throw new Error('Google Sign-In is already in progress.');
        }
        if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
          throw new Error(
            'Google Play Services is unavailable or outdated on this device.'
          );
        }
      }
      throw error;
    }
  }

  /**
   * Get cached user and sync /auth/me when an accessToken exists
   */
  static async getCurrentUser(): Promise<AuthUser | null> {
    try {
      const cached =
        (await apiClient.getUserData()) ||
        (await StorageService.getAuthUser());
      const token = await apiClient.getAccessToken();

      if (token) {
        try {
          const meResponse: any = await apiClient.getMe({ timeoutMs: 8000 });
          const remoteUser =
            meResponse?.data?.user || meResponse?.user || meResponse;
          if (remoteUser && remoteUser.email) {
            const mergedUser: AuthUser = {
              ...(cached || {}),
              ...remoteUser,
            };
            await apiClient.setUserData(mergedUser);
            await StorageService.saveAuthUser(mergedUser);
            return mergedUser;
          }
        } catch {
          // Fall back to cached user when offline
        }
      }

      return cached || null;
    } catch {
      return null;
    }
  }

  /**
   * Update user profile fields (e.g. avatarUrl, name, phone) and persist locally
   */
  static async updateUserProfile(
    currentUser: AuthUser | null,
    updates: Partial<AuthUser>
  ): Promise<AuthUser> {
    const updatedUser: AuthUser = {
      id: currentUser?.id || `guest-${Date.now()}`,
      name: currentUser?.name || 'Guest User',
      email: currentUser?.email || '',
      role: currentUser?.role || 'USER',
      ...currentUser,
      ...updates,
    };

    if (updatedUser.email) {
      await apiClient.setUserData(updatedUser);
      await StorageService.saveAuthUser(updatedUser);
    } else {
      await AsyncStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify(updatedUser));
    }

    return updatedUser;
  }

  /**
   * Load persisted guest profile if available
   */
  static async getGuestProfile(): Promise<AuthUser | null> {
    try {
      const raw = await AsyncStorage.getItem(GUEST_PROFILE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  /**
   * Logout user, clear storage and tokens
   */
  static async logout(): Promise<void> {
    try {
      const [token, refreshToken] = await Promise.all([
        apiClient.getAccessToken(),
        apiClient.getRefreshToken(),
      ]);
      if (token) {
        try {
          await apiClient.logout(refreshToken);
        } catch {
          // Ignore remote logout errors
        }
      }

      await apiClient.clearTokens();
      await StorageService.saveAuthUser(null);
      try {
        await firebaseSignOut(getAuth());
      } catch {
        // Ignore Firebase signOut errors when no Firebase user is signed in
      }
      try {
        await GoogleSignin.signOut();
      } catch {
        // Ignore Google signOut errors when not signed in with Google
      }
    } catch {
      // Ignore logout cleanup errors
    }
  }

  /**
   * Upload profile avatar image via POST /uploads when signed in remotely,
   * or keep local file URI when running in guest session.
   */
  static async uploadAvatarToBackend(
    uri: string,
    fileName?: string,
    type?: string
  ): Promise<string> {
    try {
      const token = await apiClient.getAccessToken();
      if (!token) {
        return uri;
      }
      const res = await apiClient.uploadFile({
        uri,
        name: fileName,
        type,
      });
      return res?.url || uri;
    } catch {
      return uri;
    }
  }
}
