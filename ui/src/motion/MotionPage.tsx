import { MotionPanel, type MotionProps } from './MotionHero'

export function MotionPage({profile}:MotionProps) {
  return <MotionPanel key={profile} profile={profile || 'windows'} full />
}
