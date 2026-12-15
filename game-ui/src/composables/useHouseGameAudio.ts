import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { ethers } from 'ethers';
import type { HouseRound } from '@/type/houseGame';
import type { HouseGameController } from './useHouseGame';
import { useSoundStore } from '@/store';
import { createGameAudioController, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3 } from '@/utils';

/** 下注确认、末五秒与开奖动画结束后的本期净盈亏音效。 */
export function useHouseGameAudio(game: HouseGameController, draw: {
  displayedRound: Ref<HouseRound | null>; drawing: Ref<boolean>; revealing: Ref<boolean>;
}) {
  const soundStore = useSoundStore();
  const comparison = ref(0);
  const gameAudio = createGameAudioController({
    getSettings: () => soundStore.$state,
    getComparison: () => comparison.value,
    speechLines: () => ({ dealing: '', reveal: '', settlement: () => '' }),
    outcomeAudio: (_mode, result) => result === 0 ? undefined : loadMp3(result > 0 ? 'success_02' : 'failure_01'),
    outcomeAudioInAllModes: true,
  });
  const betAudio = loadMp3('pokerchips_bet');
  const isMuted = computed(() => soundStore.muted);
  const observedRounds = new Set<string>();
  const settledRounds = new Set<string>();
  const countdownTicks = new Set<string>();
  let prepared = false;
  let disposed = false;

  // 必须在点击手势中解锁，不能等钱包交易确认后才建立音频上下文。
  function prepareAudio() {
    if (disposed || soundStore.muted || !soundStore.effects) return;
    gameAudio.ensureAudio();
    void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL], true);
    if (!prepared) gameAudio.primeEffect(betAudio);
    prepared = true;
  }

  function toggleMute() {
    soundStore.set_item('muted', !soundStore.muted);
    if (!soundStore.muted) prepareAudio();
  }

  function betAccepted(roundId: string, account: string) {
    if (disposed || game.account !== account) return;
    observedRounds.add(roundId);
    gameAudio.playEffect(betAudio, 0.85);
  }

  watch(() => [game.account, game.state.kind], () => {
    observedRounds.clear();
    settledRounds.clear();
    countdownTicks.clear();
    gameAudio.stopTransientAudio();
  }, { flush: 'sync' });

  watch(() => [soundStore.muted, soundStore.effects], () => {
    if (soundStore.muted || !soundStore.effects) gameAudio.stopTransientAudio();
    gameAudio.syncSettings();
  });

  watch(() => [game.state.round?.id, game.remaining, game.state.round?.status], () => {
    const round = game.state.round;
    const seconds = game.remaining;
    if (!round || round.status !== 1 || seconds <= 0 || seconds > 5 || game.state.loading || game.state.error || game.state.paused) return;
    const deadline = round.betDeadline > game.now ? round.betDeadline : round.revealTime;
    const key = `${round.id}:${deadline}:${seconds}`;
    if (countdownTicks.has(key)) return;
    countdownTicks.add(key);
    if (prepared && !document.hidden) gameAudio.playCountdownSound(seconds);
  });

  watch(() => [game.state.round, game.state.bets, game.state.betTotal, game.state.token, draw.displayedRound.value, draw.drawing.value, draw.revealing.value], () => {
    if (game.state.round?.status === 1) observedRounds.add(game.state.round.id);
    for (const bet of game.state.bets) {
      if (bet.outcome === 0) observedRounds.add(bet.roundId);
    }
    const round = draw.displayedRound.value;
    if (!round || round.status !== 2 || draw.drawing.value || draw.revealing.value || !game.account || !observedRounds.has(round.id) || settledRounds.has(round.id)) return;
    const bets = game.state.bets.filter(bet => bet.roundId === round.id
      && bet.player.toLowerCase() === game.account!.toLowerCase()
      && bet.token.toLowerCase() === game.state.token.toLowerCase());
    if (!bets.length || bets.some(bet => bet.outcome !== 1 && bet.outcome !== 2)) return;
    // 同期可多次下注，超过记录首屏时先补齐本期，不能用局部注单判断整期盈亏。
    const oldest = game.state.bets[game.state.bets.length - 1];
    if (oldest && Number(game.state.betTotal) > game.state.bets.length && BigInt(oldest.roundId) >= BigInt(round.id)) {
      if (!game.state.loadingMore) void game.more();
      return;
    }
    // 输注的 payout 可能仍是预估奖金，只有中奖注单的奖金才算实际返还。
    const net = bets.reduce((total, bet) => total.sub(bet.amount).add(bet.outcome === 1 ? bet.payout : 0), ethers.constants.Zero);
    comparison.value = net.isZero() ? 0 : net.gt(0) ? 1 : -1;
    settledRounds.add(round.id);
    if (prepared && !document.hidden) gameAudio.playStageSound('settlement');
  }, { deep: true, immediate: true });

  watch(draw.revealing, revealing => {
    if (revealing && prepared && !document.hidden) gameAudio.playStageSound('reveal');
  });

  onMounted(() => gameAudio.preloadAudio(GAME_AUDIO_URLS));
  onBeforeUnmount(() => { disposed = true; gameAudio.stopAudio(); });
  return { isMuted, toggleMute, prepareAudio, betAccepted };
}
