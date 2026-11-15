import { ImageResponse } from 'next/og';
import BrandMark from '@/app/components/common/BrandMark';
export const size = { width: 32, height: 32 };
export const contentType = 'image/png';
export default function Icon() {
  return new ImageResponse(<div style={{ width: '100%', height: '100%', display: 'flex' }}><BrandMark size={32} body="#17231D" eye="#ffffff" /></div>, size);
}
