import { Button } from 'react-native-paper';
import { useAppLanguage } from '../AppLanguage';
import { Notice, styles } from '../components';

export function GuideReplacementChoice({ disabled, onReturnToGuide, onDelete }: {
  disabled: boolean;
  onReturnToGuide: () => void;
  onDelete: () => void;
}) {
  const { t } = useAppLanguage();
  return <>
    <Notice tone="warning">{t('guideResolveBeforeReplacement')}</Notice>
    <Button mode="outlined" disabled={disabled} onPress={onReturnToGuide} contentStyle={styles.touchTarget}>{t('guideReturn')}</Button>
    <Button disabled={disabled} onPress={onDelete} contentStyle={styles.touchTarget}>{t('guideDeleteAndContinue')}</Button>
  </>;
}
