# PlayOS India — Signature UI & Motion Design System (`docs/DESIGN_MOTION_SPEC.md`)

Inspired by high-craft fluid mobile interfaces (reference: Duet auth & verification choreography), every PlayOS India web (`framer-motion`) and mobile (`react-native-reanimated` v3 + `react-native-gesture-handler`) screen MUST implement tactile spring physics, shared-element morphs, and zero-jank 60fps transitions.

## 1. Visual Language & Palette

- **Aurora Hero Header**: Deep Slate (`#0F172A`) base with animated layered radial mesh gradients in Electric Emerald (`#059669`), Vivid Cyan (`#06B6D4`), and Indigo (`#4F46E5`) that subtly drift and shift hue across screen states (Login vs. Signup vs. Discovery vs. Booking Pass).
- **Curved Floating Sheet Architecture**: Full-bleed dark aurora top header paired with an overlapping rounded-top (`28px` radius) crisp surface sheet (`#FFFFFF` light / `#111827` dark) sliding smoothly upward with spring physics.
- **Semantic States**:
  - Available / Verified / Primary CTA: Electric Emerald (`#059669` -> `#10B981` gradient pill buttons with soft glow shadow)
  - Held / Countdown / Pending Admin Approval: Warning Amber (`#D97706`)
  - Error / Rejected / Shake Alert: Coral Red (`#EF4444`)
  - Booked / Disabled: Muted Slate (`#64748B`)
- **Typography**: `Inter` / `Plus Jakarta Sans` headings with tight tracking (`-0.02em`), `tabular-nums` for all prices, timers, PINs, Elo scores, and settlement totals.

## 2. Mandatory Motion Choreography (Exact Reference Video Behaviour)

1. **Spring Physics Preset**:
   - Standard UI morph: `stiffness: 240, damping: 22, mass: 0.9`
   - Micro-tactile press: `scale: 0.96` on press-in (`120ms`), spring release (`stiffness: 350, damping: 20`)
   - List/Grid stagger: `35ms–45ms` per item (`opacity: 0 -> 1`, `translateY: 14px -> 0`)
2. **Auth Mode Morph (Login <-> Onboarding / Signup)**:
   - Toggling between Login and Create Profile smoothly animates the aurora header height and gradient tint while the rounded white bottom sheet resizes with layout spring animation (`layout` in Framer Motion / `LayoutAnimation` in Reanimated).
   - Form fields stagger in/out cleanly; never hard-cut or flash.
3. **Signature 6-Digit OTP Verification Choreography**:
   - **Entry**: The 6 rounded-rectangle OTP pills enter with a staggered upward wave bounce (`40ms` per box).
   - **Digit Entry**: Each digit animates in with a vertical odometer/slot-flip (`translateY: 10px -> 0, opacity: 0 -> 1`) and active border glow.
   - **Checking State (Morph-to-Orbiting-Petals)**: Immediately upon entering the 6th digit, the 6 rectangular OTP boxes **physically morph into 6 rounded pill petals arranged in a rotating circular spinner** beneath `"Checking your code"`.
   - **Error State (Invalid OTP)**: The orbiting petals snap back into the 6 horizontal input boxes with a **3-cycle damped horizontal shake** (`[-10, 10, -8, 8, -4, 0]`), red border flash, and `"Let's try again"` subtitle before rolling clear.
   - **Success State (Verified Bloom)**: The 6 orbiting petals **converge to center and bloom into a scalloped/starburst Emerald Verified Badge** with a stroked SVG checkmark drawing in (`pathLength: 0 -> 1`, `320ms`), accompanied by `"You're verified!"` and a spring-entered primary CTA.
4. **Booking & Discovery Micro-Interactions**:
   - **Slot Tap**: Tactile scale pulse + smooth bottom-sheet slide-up (`CheckoutDrawer`) with live animated countdown bar.
   - **City/Locality Switcher**: Animated bottom sheet / modal with instant spring filter pill updates.
   - **QR Ticket Card**: Subtle metallic sheen / elevation lift on open, crisp white quiet-zone QR container, and animated emerald check-in confirmation bloom.
5. **Accessibility**: Respect `prefers-reduced-motion` (web) and `AccessibilityInfo.isReduceMotionEnabled` (mobile) by falling back to clean `150ms` opacity fades.
