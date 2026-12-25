import { useState } from 'react'
import { Body, Button, Card, ErrorText, Eyebrow, Field, Heading } from './ui'
import { haptic } from './lib/haptics'

// The opening screen for anyone who isn't logged in. `name` is set when this
// device already has a profile without an email.
export function Welcome({ name, onLogIn, onSkip }) {
  return (
    <>
      <Eyebrow>GOLF SIDE GAMES</Eyebrow>
      <Heading size="xl">
        Good golf.
        <br />
        <span className="is-gold">Bad decisions.</span>
      </Heading>
      <Body muted>
        {name
          ? `You’re playing as ${name}. Log in with your email to keep your rounds and standings safe, and use them on any phone.`
          : 'Log in and your rounds, golfers and standings follow you to any phone. New here? Your email sets you up. No password.'}
      </Body>
      <div className="n-stack n-stack--md home-actions">
        <Button title="Log In With Email" onClick={onLogIn} />
        <Button title="Continue Without Login" variant="ghost" onClick={onSkip} />
      </div>
    </>
  )
}

// Logging in: email, code, and only when needed "is this profile yours?" and
// a name. The step comes from the account itself, so closing the page halfway
// picks up in the right place. (Same steps as LoginFlow.js in the iPhone app.)
//
// `profile` is null when this login has no profile yet, and undefined when it
// couldn't be loaded.
export function Login({ user, profile, pendingName, actions, onDone }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [sent, setSent] = useState(null)
  const [resent, setResent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const loggedIn = Boolean(user && !user.is_anonymous)
  // While something is loading, stay on the step that started it.
  const [held, setHeld] = useState(null)
  const next = pendingName ? 'join'
    : loggedIn && profile === undefined ? 'retry'
    : loggedIn ? (profile ? 'done' : 'name')
    : sent ? 'code' : 'email'
  const step = held || next

  const run = async fn => {
    if (busy) return false
    setHeld(step)
    setError('')
    setBusy(true)
    try {
      await fn()
      haptic.confirm?.()
      return true
    } catch (err) {
      console.error(err)
      setError(err.message || 'Something went wrong.')
      return false
    } finally {
      setBusy(false)
      setHeld(null)
    }
  }

  const send = again => run(async () => {
    setSent(await actions.sendCode(email))
    setResent(again)
  })
  const verify = () => run(() => actions.verifyCode(sent, code))
  const save = () => run(() => actions.saveName(name))
  const form = submit => ({
    className: 'n-stack n-stack--md',
    noValidate: true,
    onSubmit: event => {
      event.preventDefault()
      submit()
    }
  })

  if (step === 'email') {
    return (
      <form {...form(() => send(false))}>
        <Eyebrow>LOG IN</Eyebrow>
        <Heading>What’s your email?</Heading>
        <Body muted>We’ll send you a code. No password. If you’ve logged in before, use the same email.</Body>
        <Field label="EMAIL" type="email" autoComplete="email" autoCapitalize="none" autoFocus placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button type="submit" title="Send Code" loading={busy} loadingTitle="Sending…" />
      </form>
    )
  }

  if (step === 'code') {
    return (
      <form key="code" {...form(verify)}>
        <Eyebrow>LOG IN</Eyebrow>
        <Heading>Check your email.</Heading>
        <Body muted>We sent a code to {sent.email}. It can take a minute, and it may land in junk.</Body>
        <Field label="CODE" inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="From the email" value={code} onChange={e => setCode(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button type="submit" title="Log In" loading={busy} loadingTitle="Just a moment…" />
        <Button title={resent ? 'Code Sent Again' : 'Send It Again'} variant="ghost" disabled={busy} onClick={() => send(true)} />
        <Button
          title="Use a Different Email"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setSent(null)
            setCode('')
            setResent(false)
            setError('')
          }}
        />
      </form>
    )
  }

  if (step === 'join') {
    return (
      <>
        <Eyebrow>ONE MORE THING</Eyebrow>
        <Heading>Is this you too?</Heading>
        <Body muted>This device already had a profile called {pendingName}. If it’s yours, we’ll add its rounds and results to your account.</Body>
        <ErrorText>{error}</ErrorText>
        <Button title="Yes, That’s Me" loading={busy} loadingTitle="Adding…" onClick={() => run(actions.joinProfile)} />
        <Button title="No, Go Back to That Profile" variant="secondary" disabled={busy} onClick={() => run(actions.undoLogin).then(ok => ok && onDone())} />
      </>
    )
  }

  if (step === 'retry') {
    return (
      <>
        <Heading>You’re logged in.</Heading>
        <Body muted>We couldn’t load your profile. Try again when you have signal.</Body>
        <ErrorText>{error}</ErrorText>
        <Button title="Try Again" loading={busy} loadingTitle="Loading…" onClick={() => run(actions.reload)} />
      </>
    )
  }

  if (step === 'name') {
    return (
      <form key="name" {...form(save)}>
        <Eyebrow>YOU’RE IN</Eyebrow>
        <Heading>What do we call you?</Heading>
        <Body muted>This is the name your playing partners see.</Body>
        <Field label="YOUR NAME" autoComplete="name" autoFocus placeholder="Ben" value={name} onChange={e => setName(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button type="submit" title="Save My Name" loading={busy} />
        <Card>
          <Body muted>Already have a profile on another phone or browser? Log in there with this same email and it’ll join up with this one.</Body>
        </Card>
      </form>
    )
  }

  return (
    <>
      <Eyebrow>YOU’RE IN</Eyebrow>
      <Heading>Good to go, {profile.display_name}.</Heading>
      <Body muted>Log in with {user.email} on any phone, and your rounds, golfers and standings will be there.</Body>
      <Button title="Done" onClick={onDone} />
    </>
  )
}
