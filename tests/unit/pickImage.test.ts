import { describe, expect, it, jest } from '@jest/globals';
import * as ImagePicker from 'expo-image-picker';
import { pickImage } from '../../src/features/restaurant/pickImage';

// RF-16 · Elegir una foto de la galería en Android e iOS (Expo Go incluye expo-image-picker).
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
const launch = jest.mocked(ImagePicker.launchImageLibraryAsync);
const JPG = '/9j/4AAQSkZJRgABAQ';
const PNG = 'iVBORw0KGgoAAAANSUhEUg';

describe('pickImage', () => {
  it('pide una sola imagen con su base64 y devuelve formato, tamaño, datos y uri', async () => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///foto.jpg', base64: JPG, width: 10, height: 10, mimeType: 'image/jpeg' }] } as never);
    expect(await pickImage()).toEqual({ formato: 'image/jpeg', bytes: Math.floor(JPG.length * 3 / 4), datos: JPG, uri: 'file:///foto.jpg' });
    expect(launch).toHaveBeenCalledWith({ mediaTypes: ['images'], base64: true, quality: 0.7, allowsMultipleSelection: false });
  });

  it('el formato sale de los bytes reales, no del tipo declarado', async () => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///x', base64: PNG, width: 1, height: 1 }] } as never);
    expect((await pickImage())?.formato).toBe('image/png');
    launch.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///x', base64: 'R0lGODlh', width: 1, height: 1, mimeType: 'image/gif' }] } as never);
    expect((await pickImage())?.formato).toBe('image/gif');
  });

  it('si el usuario cancela devuelve null', async () => {
    launch.mockResolvedValueOnce({ canceled: true, assets: null } as never);
    expect(await pickImage()).toBeNull();
  });

  it('sin datos de la imagen avisa con claridad', async () => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///x', base64: null, width: 1, height: 1 }] } as never);
    await expect(pickImage()).rejects.toThrow('No pudimos leer la foto. Elige otra imagen.');
  });
});
