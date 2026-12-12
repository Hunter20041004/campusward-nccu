import { Xiaoshan } from '../buddy/Xiaoshan.tsx';

/** 品牌與導覽共用小山，保持靜態，不搶走正在對話的小山動作。 */
export function OrbMark({ size = 28 }: { size?: number }) {
  return <Xiaoshan size={size} />;
}
