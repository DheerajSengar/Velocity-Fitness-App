import { requireOptionalNativeModule } from 'expo';
import { PHOTO_PREFIX } from './settings';

const SIZE_PX = 320;

/**
 * Opens the phone's photo picker with a square crop and returns a small JPEG data URI, or null if the player cancelled.
 * Redrawing the image also drops its metadata, such as the place where it was taken.
 */
export async function pickProfilePhoto(): Promise<string | null> {
  // Loaded on demand: importing these in an app built before they were added would crash it at launch.
  if (!requireOptionalNativeModule('ExponentImagePicker') || !requireOptionalNativeModule('ExpoImageManipulator')) {
    throw new Error('Install the latest version of the app to add a photo.');
  }
  const { launchImageLibraryAsync } = require('expo-image-picker') as typeof import('expo-image-picker');
  const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as typeof import('expo-image-manipulator');

  const result = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], shape: 'oval', quality: 1 });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  const context = ImageManipulator.manipulate(asset.uri, { maxWidth: 2048, maxHeight: 2048 });
  context.resize(asset.width <= asset.height ? { width: SIZE_PX } : { height: SIZE_PX });
  const { base64 } = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
  if (!base64) throw new Error('Could not read that photo. Try another one.');
  return PHOTO_PREFIX + base64.replace(/\s/g, '');
}
