import { useEffect, useRef } from 'react';
import type { AiClient, AiRun } from './client.ts';

/**
 * 畫面要問 AI 時用這個開始，不要直接叫 client.start()：離開畫面、再問一次或按取消時會真的掛斷，
 * 不讓上一次在背後繼續問，付費金鑰才不會為了看不到的答案扣錢。
 */
export function useAiRun(client: Pick<AiClient, 'start'>): { begin(): AiRun; cancel(): void } {
  const current = useRef<AiRun | null>(null);
  const cancel = () => {
    current.current?.cancel();
    current.current = null;
  };
  useEffect(() => cancel, []);
  return {
    begin() {
      cancel();
      current.current = client.start();
      return current.current;
    },
    cancel,
  };
}
