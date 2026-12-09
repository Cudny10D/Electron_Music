import { createRouter, createWebHashHistory } from 'vue-router'

// 首页保持同步加载（启动即用），其余页面按路由拆包：首屏 JS 更小、启动更快。
import HomeView from '../views/HomeView.vue'

const SearchView = () => import('../views/SearchView.vue')
const DetailView = () => import('../views/DetailView.vue')
const MyView = () => import('../views/MyView.vue')
const LibraryView = () => import('../views/LibraryView.vue')
const CloudView = () => import('../views/CloudView.vue')
const SettingsView = () => import('../views/SettingsView.vue')
const LoginView = () => import('../views/LoginView.vue')

const routes = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/search', name: 'search', component: SearchView },
  {
    path: '/playlist/:id',
    name: 'playlist',
    component: DetailView,
    props: (route) => ({ kind: 'playlist', id: route.params.id })
  },
  {
    path: '/album/:id',
    name: 'album',
    component: DetailView,
    props: (route) => ({ kind: 'album', id: route.params.id })
  },
  {
    path: '/artist/:id',
    name: 'artist',
    component: DetailView,
    props: (route) => ({ kind: 'artist', id: route.params.id })
  },
  { path: '/likes', name: 'likes', component: DetailView, props: { kind: 'likes' } },
  { path: '/daily', name: 'daily', component: DetailView, props: { kind: 'daily' } },
  { path: '/my', name: 'my', component: MyView },
  // 侧栏专属页面：一页一个板块，和横板的 /my（Library 双栏）分开
  { path: '/recent', name: 'recent', component: LibraryView, props: { tab: 'recent' } },
  { path: '/collection', name: 'collection', component: LibraryView, props: { tab: 'collection' } },
  { path: '/downloads', name: 'downloads', component: LibraryView, props: { tab: 'downloads' } },
  { path: '/local', name: 'local', component: LibraryView, props: { tab: 'local' } },
  { path: '/cloud', name: 'cloud', component: CloudView },
  // 「历史」已并入「我的音乐」成为资料库分区；旧路由重定向过来，避免两处重复
  { path: '/history', redirect: '/my?tab=history' },
  { path: '/settings', name: 'settings', component: SettingsView },
  { path: '/login', name: 'login', component: LoginView },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

export default createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 }
  }
})
