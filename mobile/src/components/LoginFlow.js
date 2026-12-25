import { useRef, useState } from 'react'
import { Body, Button, Card, ErrorText, Eyebrow, Field, Heading, goHome } from './ui'
import { useAction } from './ProfileSections'
import { useProfile } from '../data/profile'

// Logging in: email, code, and only when needed "is this profile yours?" and
// a name. The step comes from the account itself, so closing the app halfway
// picks up in the right place.
export function LoginFlow() {
  const p = useProfile()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [sent, setSent] = useState(null)
  const [resent, setResent] = useState(false)
  const { busy, error, run } = useAction()

  // While something is loading, stay on the step that started it.
  const shown = useRef('email')
  if (!busy) {
    if (p.pendingName) shown.current = 'join'
    else if (p.loggedIn && p.profile === undefined) shown.current = 'retry'
    else if (p.loggedIn) shown.current = p.profile ? 'done' : 'name'
    else shown.current = sent ? 'code' : 'email'
  }
  const step = shown.current

  const send = again => run(async () => {
    setSent(await p.sendCode(email))
    setResent(again)
  }, { success: 'tap' })
  const verify = () => run(() => p.verifyCode(sent, code), { success: 'win' })
  const save = () => run(() => p.saveProfile(name), { success: 'win' })

  if (step === 'email') {
    return (
      <>
        <Eyebrow>LOG IN</Eyebrow>
        <Heading>What’s your email?</Heading>
        <Body muted>We’ll send you a code. No password. If you’ve logged in before, use the same email.</Body>
        <Field label="EMAIL" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" autoFocus returnKeyType="send" onSubmitEditing={() => send(false)} />
        <ErrorText>{error}</ErrorText>
        <Button title="Send Code" loading={busy} onPress={() => send(false)} feedback="press" />
      </>
    )
  }

  if (step === 'code') {
    return (
      <>
        <Eyebrow>LOG IN</Eyebrow>
        <Heading>Check your email.</Heading>
        <Body muted>We sent a code to {sent.email}. It can take a minute, and it may land in junk.</Body>
        <Field label="CODE" value={code} onChangeText={setCode} placeholder="From the email" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" autoFocus returnKeyType="done" onSubmitEditing={verify} />
        <ErrorText>{error}</ErrorText>
        <Button title="Log In" loading={busy} onPress={verify} feedback="press" />
        <Button title={resent ? 'Code Sent Again' : 'Send It Again'} variant="ghost" disabled={busy} onPress={() => send(true)} />
        <Button title="Use a Different Email" variant="ghost" disabled={busy} onPress={() => { setSent(null); setCode(''); setResent(false) }} />
      </>
    )
  }

  if (step === 'join') {
    return (
      <>
        <Eyebrow>ONE MORE THING</Eyebrow>
        <Heading>Is this you too?</Heading>
        <Body muted>This phone already had a profile called {p.pendingName}. If it’s yours, we’ll add its rounds and results to your account.</Body>
        <ErrorText>{error}</ErrorText>
        <Button title="Yes, That’s Me" loading={busy} onPress={() => run(() => p.joinProfile(), { success: 'win' })} feedback="press" />
        <Button title="No, Go Back to That Profile" variant="secondary" disabled={busy} onPress={() => run(() => p.undoLogin()).then(ok => ok && goHome())} />
      </>
    )
  }

  if (step === 'retry') {
    return (
      <>
        <Heading>You’re logged in.</Heading>
        <Body muted>We couldn’t load your profile. Try again when you have signal.</Body>
        <ErrorText>{error}</ErrorText>
        <Button title="Try Again" loading={busy} onPress={() => run(() => p.refresh())} />
      </>
    )
  }

  if (step === 'name') {
    return (
      <>
        <Eyebrow>YOU’RE IN</Eyebrow>
        <Heading>What do we call you?</Heading>
        <Body muted>This is the name your playing partners see.</Body>
        <Field label="YOUR NAME" value={name} onChangeText={setName} placeholder="Ben" autoCapitalize="words" autoFocus textContentType="givenName" returnKeyType="done" onSubmitEditing={save} />
        <ErrorText>{error}</ErrorText>
        <Button title="Save My Name" loading={busy} onPress={save} feedback="press" />
        <Card>
          <Body muted>Already have a profile on the website or another phone? Log in there with this same email and it’ll join up with this one.</Body>
        </Card>
      </>
    )
  }

  return (
    <>
      <Eyebrow>YOU’RE IN</Eyebrow>
      <Heading>Good to go, {p.profile.display_name}.</Heading>
      <Body muted>Log in with {p.user.email} on any phone or on the website, and your rounds, golfers and standings will be there.</Body>
      <Button title="Done" onPress={goHome} />
    </>
  )
}
