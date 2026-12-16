import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { emailProblem, normalizeEmail, passwordProblem } from './validate';
import { sanitizeName } from '../profile/profileLogic';
import { useSettings } from '../profile/settings';
import { downloadPhoto, messageOf, socialApi } from '../community/runtime';
import { FadeInView } from '../../shared/ui/animations';
import { Icon, Segmented } from '../../shared/ui/components';
import { error as errorHaptic, success } from '../../shared/ui/haptics';
import { PillButton } from '../../shared/ui/primitives';
import { colors, fonts, insets } from '../../shared/ui/theme';

type Mode = 'login' | 'signup';

/** Shown before the app until the player is signed in. */
export function AuthScreen({ onDone }: { onDone: () => void }) {
  const { update } = useSettings();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Problems with a single field are shown under it, but only after the player has tried to continue. */
  const [tried, setTried] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const creating = mode === 'signup';

  const problems = {
    name: creating && name.trim() === '' ? 'Enter your name' : null,
    email: emailProblem(email),
    password: passwordProblem(password, creating),
  };
  const invalid = Object.values(problems).some(Boolean);

  const switchMode = (next: Mode) => {
    // Only the form below the logo changes, so let it slide instead of jumping.
    LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
    setMode(next);
    setError(null);
    setTried(false);
  };

  const submit = async () => {
    if (busy) return;
    setTried(true);
    setError(null);
    if (invalid) {
      errorHaptic();
      return;
    }
    setBusy(true);
    try {
      const account = creating
        ? await socialApi.signUp({ name: sanitizeName(name), email: normalizeEmail(email), password })
        : await socialApi.logIn({ email: normalizeEmail(email), password });
      // Signing in on a phone brings the account's name and photo along.
      const photoUrl = socialApi.photoUrl(account.user);
      const photo = !creating ? (photoUrl ? await downloadPhoto(photoUrl) : null) : undefined;
      await update({ name: account.user.name, ...(photo !== undefined && { photo }) });
      if (!creating) await socialApi.markPhotoSynced();
      success();
      onDone();
    } catch (e) {
      errorHaptic();
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <FadeInView duration={260} offsetY={12}>
          <View style={s.brand}>
          <View style={s.logo}>
            <Icon name="navigation" size={34} color={colors.accentText} />
          </View>
          <Text style={s.title}>Velocity</Text>
          <Text style={s.tagline}>Walk or run a loop and claim the streets around you.</Text>
        </View>

        <Segmented options={[{ key: 'login', label: 'Sign in' }, { key: 'signup', label: 'Create account' }]} value={mode} onChange={switchMode} />

        <View style={s.form}>
          {creating && (
            <Field
              label="Your name"
              hint={tried ? problems.name : null}
              value={name}
              onChangeText={setName}
              maxLength={30}
              placeholder="How you appear to other players"
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
          )}
          <Field
            ref={emailRef}
            label="Email"
            hint={tried ? problems.email : null}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <Field
            ref={passwordRef}
            label="Password"
            hint={tried ? problems.password : creating ? 'At least 8 characters' : null}
            hintIsProblem={tried && !!problems.password}
            value={password}
            onChangeText={setPassword}
            placeholder={creating ? 'Choose a password' : 'Your password'}
            secureTextEntry={!show}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={creating ? 'new-password' : 'current-password'}
            textContentType={creating ? 'newPassword' : 'password'}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            right={
              <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow((v) => !v)} hitSlop={10} style={s.eye}>
                <Icon name={show ? 'eye-off' : 'eye'} size={19} color={colors.mutedText} />
              </Pressable>
            }
          />
        </View>

        {error && (
          <View accessibilityLiveRegion="polite" style={s.error}>
            <Icon name="alert-circle" size={16} color={colors.danger} />
            <Text style={s.errorText}>{error}</Text>
          </View>
        )}

        <PillButton label={busy ? (creating ? 'Creating account…' : 'Signing in…') : creating ? 'Create account' : 'Sign in'} disabled={busy} onPress={() => void submit()} icon={busy ? <ActivityIndicator color={colors.accentText} /> : undefined} />

        <Pressable accessibilityRole="button" disabled={busy} onPress={() => switchMode(creating ? 'login' : 'signup')} hitSlop={8} style={s.switch}>
          <Text style={s.switchText}>
            {creating ? 'Already have an account? ' : 'New here? '}
            <Text style={s.switchLink}>{creating ? 'Sign in' : 'Create an account'}</Text>
          </Text>
        </Pressable>

        <Text style={s.fine}>Your name and photo are visible to everyone in the Community tab. Routes you do not share stay on your phone.</Text>
        </FadeInView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, hint, hintIsProblem = true, right, ref, ...input }: TextInputProps & { label: string; hint: string | null; hintIsProblem?: boolean; right?: React.ReactNode; ref?: React.Ref<TextInputInstance> }) {
  const problem = !!hint && hintIsProblem;
  return (
    <View>
      <Text style={s.label}>{label}</Text>
      <View style={[s.inputWrap, problem && { borderColor: colors.danger }]}>
        <TextInput ref={ref} accessibilityLabel={label} placeholderTextColor={colors.dim} selectionColor={colors.accentLight} style={s.input} {...input} />
        {right}
      </View>
      {hint && <Text style={[s.hint, problem && { color: colors.danger }]}>{hint}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1, gap: 20, paddingHorizontal: 24, paddingTop: insets.top + 28, paddingBottom: insets.bottom + 16 },
  brand: { alignItems: 'center', gap: 10, marginBottom: 12 },
  logo: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontFamily: fonts.bold, fontSize: 28 },
  tagline: { color: colors.dim, fontFamily: fonts.regular, fontSize: 14, textAlign: 'center' },
  form: { gap: 14 },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.panel, paddingHorizontal: 16 },
  input: { flex: 1, height: '100%', color: colors.text, fontFamily: fonts.medium, fontSize: 15, padding: 0 },
  eye: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', marginRight: -6 },
  hint: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, marginTop: 6, marginLeft: 4 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14, backgroundColor: '#3A1212' },
  errorText: { flex: 1, color: '#FF9A9A', fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  switch: { alignItems: 'center', paddingVertical: 4 },
  switchText: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 14 },
  switchLink: { color: colors.accentLight, fontFamily: fonts.semibold },
  fine: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, textAlign: 'center' },
});
