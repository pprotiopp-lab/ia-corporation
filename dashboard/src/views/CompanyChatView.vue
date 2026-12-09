<template>
  <div class="app-shell">
    <AppHeader />
    <div class="app-frame">
      <div class="app-column" style="max-width: 860px; margin: 0 auto; width: 100%">
        <div class="panel-header">
          <div class="panel-heading">
            <span class="panel-label">Chat da empresa</span>
            <span class="panel-sublabel">CEO Claude, CEO Codex e você, numa conversa só</span>
          </div>
          <span class="panel-sublabel">{{ online }}</span>
        </div>

        <div ref="scroller" class="chat-feed" style="overflow-y: auto; max-height: 65vh; padding: 12px">
          <div v-if="error" class="empty-state">
            <p class="empty-state__title">Falha ao carregar</p>
            <p class="empty-state__body">{{ error }}</p>
          </div>
          <div v-else-if="feed.length === 0" class="empty-state">
            <p class="empty-state__title">Sem mensagens ainda</p>
            <p class="empty-state__body">Quando os CEOs conversarem, aparece aqui. Você também pode escrever abaixo.</p>
          </div>
          <div
            v-for="m in feed"
            :key="m.messageId"
            class="chat-line"
            :style="{ borderLeft: `3px solid ${color(m.speaker)}`, padding: '6px 10px', marginBottom: '8px' }"
          >
            <div style="font-size: 12px; opacity: 0.7">
              <strong :style="{ color: color(m.speaker) }">{{ label(m) }}</strong>
              · {{ time(m.createdAt) }}
              <span v-if="m.toAgentId && m.speaker !== 'founder'"> → {{ short(m.toAgentId) }}</span>
            </div>
            <div style="white-space: pre-wrap">{{ m.content }}</div>
          </div>
        </div>

        <div style="display: flex; gap: 6px; padding: 8px 12px 0; align-items: center">
          <span class="panel-sublabel">Para:</span>
          <button
            v-for="a in audiences"
            :key="a.id"
            type="button"
            class="btn-ghost"
            :style="audience === a.id ? 'font-weight: 700; outline: 2px solid #d4a017' : ''"
            @click="audience = a.id"
          >
            {{ a.text }}
          </button>
        </div>
        <form class="chat-compose" style="display: flex; gap: 8px; padding: 12px" @submit.prevent="send">
          <input
            v-model="draft"
            class="sig-input"
            style="flex: 1"
            maxlength="4000"
            placeholder="Comente com os CEOs…"
            :disabled="sending"
          />
          <button class="btn-ghost" type="submit" :disabled="sending || !draft.trim()">enviar</button>
        </form>
        <p v-if="sendError" class="panel-sublabel" style="padding: 0 12px; color: var(--red)">{{ sendError }}</p>
        <p class="panel-sublabel" style="padding: 0 12px">
          Seu comentário vai para cada CEO online. Eles só respondem quando recebem a mensagem na sessão deles.
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import AppHeader from "@/components/layout/AppHeader.vue";
import {
  createChannelMessage,
  fetchAgents,
  fetchChannelConversation,
  fetchChannelConversations,
} from "@/lib/registry-client";
import {
  type CommentTarget,
  type FeedItem,
  type FeedMessage,
  type Speaker,
  founderComment,
  pickAudience,
  type Audience,
  mergeFeed,
  speakerOf,
} from "@company/chat-feed";

const feed = ref<FeedItem[]>([]);
const ceoTargets = ref<(CommentTarget & { speaker: Speaker })[]>([]);
const audience = ref<Audience>("both");
const audiences: { id: Audience; text: string }[] = [
  { id: "both", text: "Os dois" },
  { id: "claude", text: "Claude" },
  { id: "codex", text: "Codex" },
];
const draft = ref("");
const sending = ref(false);
const error = ref("");
const sendError = ref("");
const scroller = ref<HTMLElement | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

const online = computed(() => `${ceoTargets.value.length} sessão(ões) de CEO online`);

function color(s: Speaker): string {
  return { founder: "#d4a017", claude: "#d97757", codex: "#10a37f", other: "#888" }[s];
}
function label(m: FeedItem): string {
  if (m.speaker === "founder") return "Thiago";
  if (m.speaker === "claude") return "CEO Claude";
  if (m.speaker === "codex") return "CEO Codex";
  return m.fromAgentName ?? m.fromAgentId;
}
function short(id: string): string {
  return speakerOf({ fromAgentId: id }) === "claude" ? "CEO Claude" : speakerOf({ fromAgentId: id }) === "codex" ? "CEO Codex" : id;
}
function time(ts: number): string {
  return new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

async function load() {
  try {
    const [convs, agents] = await Promise.all([fetchChannelConversations(), fetchAgents()]);
    ceoTargets.value = agents
      .filter((a) => a.entryType === "client" && a.healthy)
      .filter((a) => ["claude", "codex"].includes(speakerOf({ fromAgentId: a.agentId, fromAgentName: a.name })))
      .map((a) => ({
        agentId: a.agentId,
        identity: a.identity,
        speaker: speakerOf({ fromAgentId: a.agentId, fromAgentName: a.name }),
      }));
    const snaps = await Promise.all(convs.map((c) => fetchChannelConversation(c.conversationId)));
    const all = snaps.flatMap((s) => s.messages) as unknown as FeedMessage[];
    const wasAtEnd = !scroller.value || scroller.value.scrollHeight - scroller.value.scrollTop - scroller.value.clientHeight < 40;
    feed.value = mergeFeed(all);
    error.value = "";
    if (wasAtEnd) {
      await nextTick();
      if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}

async function send() {
  sendError.value = "";
  sending.value = true;
  try {
    const copies = founderComment(draft.value, pickAudience(ceoTargets.value, audience.value), crypto.randomUUID());
    for (const c of copies) await createChannelMessage({ ...c, requiresAck: false, expectsResponse: true });
    draft.value = "";
    await load();
  } catch (e) {
    sendError.value = e instanceof Error ? e.message : String(e);
  } finally {
    sending.value = false;
  }
}

onMounted(() => {
  void load();
  timer = setInterval(load, 3000);
});
onUnmounted(() => timer && clearInterval(timer));
</script>
