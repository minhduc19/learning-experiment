import { createRouter, createWebHistory } from 'vue-router'

const bookingPages = ['private-booking-management', 'index-checkout', 'index-bookings', 'index-cleaner', 'index-listing-metadata', 'index-upload', 'index-documents', 'booking-database']

const routes = [
  { path: '/ideas/pdf-annotator', name: 'pdf-annotator', component: () => import('../views/PdfAnnotatorView.vue') },
  { path: '/ideas/pdf-annotator-v2', name: 'pdf-annotator-v2', component: () => import('../views/PdfAnnotatorV2View.vue') },
  ...bookingPages.map(page => ({ path: '/' + page, name: page, component: () => import('../views/BookingManagementView.vue') })),
  { path: '/:pathMatch(.*)*', redirect: '/private-booking-management' },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

// A deploy replaces the page files, so a tab opened before it has to reload once.
router.onError((error, to) => {
  if (sessionStorage.getItem('reloaded-for') === to.fullPath) return
  sessionStorage.setItem('reloaded-for', to.fullPath)
  location.assign(to.fullPath)
})
router.afterEach(() => sessionStorage.removeItem('reloaded-for'))

export default router
