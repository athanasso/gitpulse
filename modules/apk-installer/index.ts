import { Platform } from 'react-native';
import { requireOptionalNativeModule, EventSubscription } from 'expo-modules-core';

export interface ApkDownloadProgressEvent {
  url: string;
  fileName: string;
  bytesRead: number;
  totalBytes: number;
  progress: number;
}

export interface ApkInstallResult {
  status: 'launched' | 'needs_permission' | 'unsupported';
  path?: string;
}

interface NativeApkInstallerModule {
  canRequestPackageInstalls(): boolean;
  openInstallPermissionSettings(): boolean;
  installApkFromUrl(
    url: string,
    fileName: string,
    authHeader?: string | null,
    acceptHeader?: string | null
  ): Promise<ApkInstallResult>;
  addListener?(
    eventName: 'onApkDownloadProgress',
    listener: (event: ApkDownloadProgressEvent) => void
  ): EventSubscription;
}

const NativeApkInstaller =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<NativeApkInstallerModule>('ApkInstaller')
    : null;

export const ApkInstaller = {
  isAvailable(): boolean {
    return Platform.OS === 'android' && NativeApkInstaller != null;
  },

  canRequestPackageInstalls(): boolean {
    if (!NativeApkInstaller) return false;
    return NativeApkInstaller.canRequestPackageInstalls();
  },

  openInstallPermissionSettings(): boolean {
    if (!NativeApkInstaller) return false;
    return NativeApkInstaller.openInstallPermissionSettings();
  },

  async installApkFromUrl(
    url: string,
    fileName: string,
    authHeader?: string | null,
    acceptHeader?: string | null
  ): Promise<ApkInstallResult> {
    if (!NativeApkInstaller) {
      return { status: 'unsupported' };
    }
    return await NativeApkInstaller.installApkFromUrl(
      url,
      fileName,
      authHeader ?? null,
      acceptHeader ?? null
    );
  },

  addProgressListener(
    listener: (event: ApkDownloadProgressEvent) => void
  ): EventSubscription | null {
    if (!NativeApkInstaller || typeof NativeApkInstaller.addListener !== 'function') {
      return null;
    }
    return NativeApkInstaller.addListener('onApkDownloadProgress', listener);
  },
};
