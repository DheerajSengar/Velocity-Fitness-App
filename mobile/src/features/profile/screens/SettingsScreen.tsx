import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, LayoutAnimation, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { socialApi } from '../../community/runtime';
import { getTrackingService } from '../../tracking/runtime';
import { readActivityRecognition, readPermissions } from '../../tracking/permissions';
import type { PermissionSnapshot } from '../../tracking/trackingMode';
import { useSettings } from '../settings';
import { FadeInView } from '../../../shared/ui/animations';
import { Avatar, Icon, ScreenShell, Segmented, type IconName } from '../../../shared/ui/components';
import { selection } from '../../../shared/ui/haptics';
import { HoldButton } from '../../../shared/ui/primitives';
import { colors, fonts } from '../../../shared/ui/theme';

interface Props {
  onBack: () => void;
  onEditProfile: () => void;
  onViewProfile: () => void;
  onFaq: () => void;
}

type Section = 'app' | 'privacy' | 'plans' | 'integrations' | 'support';

export function SettingsScreen({ onBack, onEditProfile, onViewProfile, onFaq }: Props) {
  const { settings, update } = useSettings();
  const [open, setOpen] = useState<Section | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  useEffect(() => {
    void socialApi.email().then(setEmail, () => undefined);
  }, []);

  const signOut = () =>
    Alert.alert('Sign out?', 'Routes you recorded stay on this phone. Your posts and territory stay with your account, and you can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void socialApi.signOut().catch(() => setNotice('Could not sign out. Please try again.')) },
    ]);

  const toggle = (s: Section) => {
    selection();
    LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
    setOpen((o) => (o === s ? null : s));
  };

  const soon = (text: string) => {
    setNotice(text);
  };
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <View style={{ flex: 1 }}>
      <ScreenShell title="Settings" onBack={onBack}>
        <View style={s.profileRow}>
          <Avatar name={settings.name} photo={settings.photo} size={56} onPress={onEditProfile} label="Edit profile" />
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={2}>
              {settings.name}
            </Text>
            {email !== '' && (
              <Text style={s.email} numberOfLines={1}>
                {email}
              </Text>
            )}
          </View>
          <Pressable accessibilityRole="button" onPress={onViewProfile} style={s.viewProfile}>
            <Text style={s.viewProfileText}>VIEW PROFILE</Text>
          </Pressable>
        </View>

        <Row icon="search" label="Add friends" kind="go" onPress={() => soon('Adding friends is not available yet. Everyone’s activities are in the Community tab.')} />
        <Row icon="edit-2" label="Edit profile" kind="go" onPress={onEditProfile} />

        <Row icon="sliders" label="App settings" kind="expand" open={open === 'app'} onPress={() => toggle('app')}>
          <Text style={s.label}>Distance units</Text>
          <Segmented options={[{ key: 'km', label: 'Kilometres' }, { key: 'mi', label: 'Miles' }]} value={settings.units} onChange={(units) => void update({ units })} />
          <Text style={[s.label, { marginTop: 16 }]}>Default activity</Text>
          <Segmented options={[{ key: 'walking', label: 'Walk' }, { key: 'running', label: 'Run' }]} value={settings.defaultActivity} onChange={(defaultActivity) => void update({ defaultActivity })} />
        </Row>

        <Row icon="shield" label="Privacy" kind="expand" open={open === 'privacy'} onPress={() => toggle('privacy')}>
          <PrivacyBody />
        </Row>

        <Row icon="credit-card" label="Plans & Purchases" kind="expand" open={open === 'plans'} onPress={() => toggle('plans')}>
          <Text style={s.body}>There are no paid plans or purchases. Nothing to manage here yet.</Text>
        </Row>

        <Row icon="grid" label="Integrations" kind="expand" open={open === 'integrations'} onPress={() => toggle('integrations')}>
          <Text style={s.body}>No health or fitness apps are connected, and connections are not available yet.</Text>
        </Row>

        <Row icon="help-circle" label="FAQs" kind="go" onPress={onFaq} />

        <Row icon="message-square" label="Support" kind="expand" open={open === 'support'} onPress={() => toggle('support')}>
          <Text style={s.body}>Version {Constants.expoConfig?.version ?? 'unknown'}</Text>
          <Text style={[s.body, { marginTop: 6 }]}>No support contact is configured yet.</Text>
        </Row>

        <Pressable accessibilityRole="button" onPress={signOut} style={({ pressed }) => [s.signOut, pressed && { opacity: 0.7 }]}>
          <Icon name="log-out" size={18} color={colors.danger} />
          <Text style={s.signOutText}>Sign out</Text>
        </Pressable>
      </ScreenShell>
      {notice && (
        <FadeInView duration={180} offsetY={10} style={s.toastWrap}>
          <View style={s.toast} pointerEvents="none">
            <Text style={s.toastText}>{notice}</Text>
          </View>
        </FadeInView>
      )}
    </View>
  );
}

function PrivacyBody() {
  const [perms, setPerms] = useState<PermissionSnapshot | null>(null);
  const [motion, setMotion] = useState<boolean | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setPerms(await readPermissions());
    setMotion(await readActivityRecognition());
  }, []);
  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);

  const word = (v: string) => (v === 'granted' ? 'Allowed' : v === 'blocked' ? 'Blocked' : v === 'denied' ? 'Denied' : 'Not asked');
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.body}>Routes are stored on this phone. A route is uploaded only when you share it: then everyone can see the post and any territory it claims. Your display name is sent to the server when you open the map or Community.</Text>
      <PermRow label="Location (while using)" value={perms ? word(perms.foreground) : '…'} ok={perms?.foreground === 'granted'} />
      <PermRow label="Location (all the time)" value={perms ? word(perms.background) : '…'} ok={perms?.background === 'granted'} />
      <PermRow label="Notifications" value={perms ? word(perms.notifications) : '…'} ok={perms?.notifications === 'granted'} />
      <PermRow label="Physical activity" value={motion === null ? '…' : motion ? 'Allowed' : 'Not allowed'} ok={motion === true} />
      <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={s.linkBtn}>
        <Text style={s.linkBtnText}>OPEN SYSTEM SETTINGS</Text>
      </Pressable>
      <Text style={[s.body, { marginTop: 6 }]}>Delete all saved routes from this phone. Settings and any recording in progress are kept. This cannot be undone.</Text>
      <HoldButton
        label="Hold to delete routes"
        onComplete={() => {
          void (async () => {
            const n = await (await getTrackingService()).deleteAllFinished();
            setDeleted(n === 0 ? 'There were no saved routes.' : `Deleted ${n} route${n === 1 ? '' : 's'}.`);
          })();
        }}
      />
      {deleted && <Text style={[s.body, { color: colors.accentLight }]}>{deleted}</Text>}
    </View>
  );
}

function PermRow({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <View style={s.permRow}>
      <Text style={s.permLabel}>{label}</Text>
      <Text style={[s.permValue, { color: ok ? colors.accentLight : colors.orange }]}>{value}</Text>
    </View>
  );
}

function Row(props: { icon: IconName; label: string; kind: 'go' | 'expand'; onPress: () => void; open?: boolean; children?: ReactNode }) {
  return (
    <View style={s.rowWrap}>
      <Pressable accessibilityRole="button" accessibilityState={props.kind === 'expand' ? { expanded: !!props.open } : undefined} onPress={props.onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
        <Icon name={props.icon} size={20} />
        <Text style={s.rowLabel}>{props.label}</Text>
        <Icon name={props.kind === 'go' ? 'chevron-right' : props.open ? 'minus' : 'plus'} size={20} color={colors.mutedText} />
      </Pressable>
      {props.open && props.children && (
        <FadeInView duration={180} offsetY={-4} style={s.rowBody}>
          {props.children}
        </FadeInView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 22 },
  name: { color: colors.text, fontFamily: fonts.bold, fontSize: 20 },
  email: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12.5, marginTop: 2 },
  viewProfile: { paddingBottom: 4, borderBottomWidth: 2, borderBottomColor: colors.accent },
  viewProfileText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 1.1 },
  promo: { flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: '#FFFFFF', borderRadius: 22, padding: 20, marginBottom: 10 },
  promoTitle: { color: '#0E1530', fontFamily: fonts.bold, fontSize: 19 },
  promoBody: { color: '#33405F', fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 4 },
  rowWrap: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 54 },
  rowLabel: { flex: 1, color: colors.text, fontFamily: fonts.regular, fontSize: 15 },
  rowBody: { paddingLeft: 34, paddingBottom: 18, gap: 8 },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 6 },
  body: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 19 },
  permRow: { flexDirection: 'row', justifyContent: 'space-between' },
  permLabel: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 12.5 },
  permValue: { fontFamily: fonts.semibold, fontSize: 12.5 },
  linkBtn: { alignSelf: 'flex-start', paddingVertical: 8 },
  linkBtnText: { color: colors.accentLight, fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 1 },
  signOut: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 28, marginBottom: 12, height: 48, borderRadius: 24, borderWidth: 1, borderColor: colors.border },
  signOutText: { color: colors.danger, fontFamily: fonts.semibold, fontSize: 14 },
  toastWrap: { position: 'absolute', left: 20, right: 20, bottom: 36 },
  toast: { backgroundColor: colors.panel, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14 },
  toastText: { color: colors.text, fontFamily: fonts.medium, fontSize: 13, textAlign: 'center' },
});