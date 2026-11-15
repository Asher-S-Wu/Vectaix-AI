import { ImageResponse } from 'next/og';
import BrandMark from '@/app/components/common/BrandMark';
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';
// Home-screen icons are masked by the system, so the face fills the whole tile.
export default function Icon() {
  return new ImageResponse(<div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#17231D' }}><BrandMark size={180} body="#17231D" eye="#ffffff" /></div>, size);
}
