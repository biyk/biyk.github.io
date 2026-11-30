<template>
    <div class="container" :class="{ 'ctrl-mode': ctrlMode }">
        <h1 :title="log.today_points">{{hero.hero_name}} {{parseFloat(hero.hero_money).toFixed(0)}} ({{ currentTime }})</h1>
        <el-tabs v-model="activeTab">
            <el-tab-pane label="Календарь" name="calendar">
                <TodoList filter="calendar" :ctrl-mode="ctrlMode" />
            </el-tab-pane>
            <el-tab-pane label="Добавить" name="new">
                <TodoNew />
            </el-tab-pane>
            <el-tab-pane label="Магазин" name="shop">
                <Shop/>
            </el-tab-pane>
            <el-tab-pane label="Настройки" name="settings">
                <Settings/>
            </el-tab-pane>
        </el-tabs>
        <img src="@/assets/logo.png" class="vue-logo" alt="Vue.js Logo" />
    </div>
</template>

<script>
import { computed, onMounted, onBeforeUnmount } from 'vue'
import TodoNew from "@/components/TodoNew.vue"
import TodoList from "@/components/TodoList.vue"
import Settings from "@/components/Settings.vue"
import { useStore } from 'vuex'
import './assets/styles/App.css'
import { startTaskAgent, stopTaskAgent } from "@/agents/taskAgent.js"
import Shop from "@/components/Shop.vue";
import {calcExecutions} from "@/utils/tasks.js";  // ← 🔥
import { formatDateTime } from "@/utils/format.js"
import { formatAuthLeft } from "@/utils/auth.js"
import { initGoogleAuth } from "@/utils/googleAuth.js"

export default {
    data() {
        return {
            currentTime: formatDateTime(),
            authTimer: null,
            signoutLabel: null,
            log:{},
            ctrlMode: false
        };
    },
    components: {
        Shop,
        Settings,
        TodoNew,
        TodoList
    },
    computed: {
        hero() {
            return this.$store.getters["hero/getHero"];
        },
    },
    setup() {
        const activeTab = computed({
            get() {
                return window.location.hash.replace('#/', '') || 'calendar';
            },
            set(val) {
                window.location.hash = val;
            }
        });

        const store = useStore();

        onMounted(() => {
            startTaskAgent(store);
        });

        onBeforeUnmount(() => {
            stopTaskAgent();
        });

        return { activeTab };
    },
    methods: {
        // Отсчёт остатка авторизации Google — в подпись кнопки Sign Out (новый элемент и стили не заводим)
        renderAuthCountdown() {
            const button = document.getElementById('signout_button');
            if (!button) return;
            if (this.signoutLabel === null) this.signoutLabel = button.textContent.trim();
            const left = formatAuthLeft(localStorage.getItem('gapi_token_expires'));
            button.textContent = left;
        },
        renderSleepCost() {
            const el = document.getElementById('sleep_week_cost');
            if (!el) return;
            const val = this.log && this.log.sleep_week_avg;
            el.textContent = (val === 0 || val) ? `😴 ${val}` : '';
        },
        handleCtrlDown(e) {
            if (e.key === 'Control') this.ctrlMode = true;
        },
        handleCtrlUp(e) {
            if (e.key === 'Control') this.ctrlMode = false;
        },
        handleWindowBlur() {
            this.ctrlMode = false;
        },
    },
    beforeUnmount() {
        clearInterval(this.authTimer);
        window.removeEventListener('keydown', this.handleCtrlDown);
        window.removeEventListener('keyup', this.handleCtrlUp);
        window.removeEventListener('blur', this.handleWindowBlur);
    },
    async mounted() {
        initGoogleAuth();
        window.addEventListener('keydown', this.handleCtrlDown);
        window.addEventListener('keyup', this.handleCtrlUp);
        window.addEventListener('blur', this.handleWindowBlur);
        this.$store.dispatch("hero/initHero");
        this.timer = setInterval(() => {
            this.currentTime = formatDateTime();
        }, 1000);
        this.renderAuthCountdown();
        this.authTimer = setInterval(() => {
            this.renderAuthCountdown();
        }, 1000);
        this.log = await calcExecutions(this.$store);
        this.renderSleepCost();
    }
}
</script>

