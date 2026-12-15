<template>
  <div v-if="account" class="mt-3 rounded-3 border border-#c69d4f/25 bg-#07182b p-3 text-3 text-#c5d0dc">
    <p class="m-0">{{ t('seed仅保存在此浏览器，清除数据或换设备前请备份') }}</p>
    <div class="mt-2 flex flex-wrap gap-3"><button class="border-none bg-transparent p-0 text-#f7c95d underline" type="button" @click="download">{{ t('导出备份') }}</button><label class="cursor-pointer text-#f7c95d underline">{{ t('导入备份') }}<input class="hidden" type="file" accept="application/json,.json" @change="upload" /></label><button v-if="token && token !== zero" class="border-none bg-transparent p-0 text-#f7c95d underline" type="button" :disabled="busy" @click="revoke">{{ t('撤销授权') }}</button></div>
    <p v-if="message" class="mb-0 break-words" role="status">{{ t(message) }}</p>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { revokeGameAllowance } from '@/web3/approval';
import { getRpsRouterAddress } from '@/web3/rps/config';
import { getNineThirtyRouterAddress } from '@/web3/nineThirty/config';
import { exportRpsVaultPayload, importRpsVaultPayload } from '@/web3/rps/vault';
import { exportNineThirtyVaultPayload, importNineThirtyVaultPayload } from '@/web3/nineThirty/vault';
const props = defineProps<{ account: string | null; game: 'ssp' | 'ninehalf'; token?: string }>();
const emit = defineEmits<{ restored: [] }>();
const { t } = useI18n();
const message = ref('');
const busy = ref(false);
const zero = ethers.constants.AddressZero;
async function revoke() {
  if (!props.token || busy.value) return;
  busy.value = true;
  try { await revokeGameAllowance(props.token, props.game === 'ssp' ? getRpsRouterAddress() : getNineThirtyRouterAddress()); message.value = '已撤销授权'; }
  catch (error) { message.value = (error as Error).message; }
  finally { busy.value = false; }
}
function download() {
  if (!props.account) return;
  const payload = props.game === 'ssp' ? exportRpsVaultPayload(props.account) : exportNineThirtyVaultPayload(props.account);
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `${props.game}-backup-${props.account}.json`; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || !props.account) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('备份文件过大');
    const data = JSON.parse(await file.text());
    if (props.game === 'ssp') importRpsVaultPayload(props.account, data); else importNineThirtyVaultPayload(props.account, data);
    message.value = '备份已导入'; emit('restored');
  } catch (error) { message.value = (error as Error).message; }
  finally { input.value = ''; }
}
</script>
