import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ensureAnonymousUser } from './rounds'
import { getHostedRound } from './host'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createLogin } from '../../../shared/login.js'

const login = createLogin(supabase, AsyncStorage)

// The signed-in golfer's profile and everything hanging off it: saved golfers
// (guests and linked golfers), saved groups (round line-ups of 2-4) and golf
// groups (crews for standings). Same tables and rules as the web app.

const ProfileContext = createContext(null)
export const useProfile = () => useContext(ProfileContext)

const PROFILE_FIELDS = 'id, display_name, golfer_code, created_at, updated_at'
const GOLFER_FIELDS = 'id, display_name, linked_profile_id, created_at'
const byName = (a, b) => a.display_name.localeCompare(b.display_name)

async function fetchSavedGolfers(userId) {
  const { data, error } = await supabase
    .from('saved_golfers')
    .select(GOLFER_FIELDS)
    .eq('owner_user_id', userId)
    .order('display_name', { ascending: true })
  if (error) throw error
  return data || []
}

async function fetchSavedGroups(userId) {
  const { data, error } = await supabase
    .from('saved_groups')
    .select('id, name, created_at, saved_group_members ( id, display_name, profile_id, member_order )')
    .eq('owner_user_id', userId)
    .order('name', { ascending: true })
  if (error) throw error
  return (data || []).map(group => ({
    ...group,
    members: [...(group.saved_group_members || [])].sort((a, b) => Number(a.member_order) - Number(b.member_order))
  }))
}

// Errors are swallowed so a missing golf_groups table never blocks the profile.
async function fetchGolfGroups(profileId) {
  try {
    const { data: memberRows, error: memberError } = await supabase
      .from('golf_group_members')
      .select('group_id')
      .eq('profile_id', profileId)
    if (memberError) throw memberError
    const ids = (memberRows || []).map(row => row.group_id)
    const orFilter = ids.length ? `created_by.eq.${profileId},id.in.(${ids.join(',')})` : `created_by.eq.${profileId}`
    const { data, error } = await supabase
      .from('golf_groups')
      .select('id, name, created_by, created_at, golf_group_members ( profile_id, profiles ( display_name ) )')
      .or(orFilter)
      .order('name', { ascending: true })
    if (error) throw error
    return (data || []).map(group => ({
      ...group,
      members: (group.golf_group_members || []).map(member => {
        const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles
        return { profile_id: member.profile_id, display_name: profile?.display_name || 'THE POT golfer' }
      })
    }))
  } catch {
    return []
  }
}

export function ProfileProvider({ children }) {
  const [user, setUser] = useState(null)
  // null = this login has no profile yet, undefined = it couldn't be loaded.
  const [profile, setProfile] = useState(null)
  // The name on this phone's old profile, while we ask if it's the golfer's own.
  const [pendingName, setPendingName] = useState(null)
  const [savedGolfers, setSavedGolfers] = useState([])
  const [savedGroups, setSavedGroups] = useState([])
  const [golfGroups, setGolfGroups] = useState([])
  const [ready, setReady] = useState(false)
  // What the home screen opens as: 'login' until they log in or skip it.
  const [opening, setOpening] = useState('checking')

  const loadFor = useCallback(async nextUser => {
    if (!nextUser) {
      setUser(null)
      setProfile(null)
      setSavedGolfers([])
      setSavedGroups([])
      setGolfGroups([])
      return null
    }
    const { data, error } = await supabase.from('profiles').select(PROFILE_FIELDS).eq('id', nextUser.id).maybeSingle()
    setUser(nextUser)
    setProfile(error ? undefined : data || null)
    if (error) throw error
    if (data?.display_name) {
      const [golfers, groups, crews] = await Promise.all([
        fetchSavedGolfers(nextUser.id),
        fetchSavedGroups(nextUser.id),
        fetchGolfGroups(nextUser.id)
      ])
      setSavedGolfers(golfers)
      setSavedGroups(groups)
      setGolfGroups(crews)
    }
    return data || null
  }, [])

  useEffect(() => {
    let cancelled = false
    // Someone in the middle of scoring a round goes straight back to it.
    getHostedRound()
      .then(hosted => !hosted && login.opensOnLogin())
      .catch(() => false)
      .then(asks => !cancelled && setOpening(asks ? 'login' : 'home'))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    login
      .pendingMove()
      .then(name => {
        if (!cancelled) setPendingName(name)
        return supabase.auth.getSession()
      })
      .then(({ data }) => (cancelled ? null : loadFor(data.session?.user || null)))
      .catch(() => {})
      .finally(() => !cancelled && setReady(true))
    return () => {
      cancelled = true
    }
  }, [loadFor])

  const actions = useMemo(() => {
    const requireUser = () => {
      if (!user?.id) throw new Error('Create your profile first.')
      return user
    }

    const reload = async () => {
      const { data, error } = await supabase.auth.getSession()
      if (error) throw error
      return loadFor(data.session?.user || null)
    }

    return {
      refresh: reload,

      skipLogin() {
        login.skipLogin().catch(() => {})
        setOpening('home')
      },

      sendCode: login.sendCode,

      async verifyCode(sent, code) {
        setPendingName(await login.verifyCode(sent, code, profile?.display_name))
        await reload()
      },

      async joinProfile() {
        await login.joinProfile()
        setPendingName(null)
        await reload()
      },

      async undoLogin() {
        await login.undoLogin()
        setPendingName(null)
        await reload()
      },

      async logOut() {
        if (await getHostedRound()) throw new Error('Finish or leave the round you’re scoring first.')
        await login.logOut()
        await loadFor(null)
        setOpening('login')
      },

      async saveProfile(name) {
        const displayName = name.trim()
        if (!displayName) throw new Error('Enter the name you want your playing partners to see.')
        const profileUser = user || (await ensureAnonymousUser())
        const { data, error } = await supabase
          .from('profiles')
          .upsert({ id: profileUser.id, display_name: displayName, updated_at: new Date().toISOString() }, { onConflict: 'id' })
          .select(PROFILE_FIELDS)
          .single()
        if (error) throw error
        await loadFor(profileUser)
        return data
      },

      async addGuest(name) {
        const me = requireUser()
        const displayName = name.trim()
        if (!displayName) throw new Error('Enter a name for the golfer.')
        if (savedGolfers.some(g => g.display_name.toLowerCase() === displayName.toLowerCase())) {
          throw new Error(`${displayName} is already in My Golfers.`)
        }
        const { data, error } = await supabase
          .from('saved_golfers')
          .insert({ owner_user_id: me.id, display_name: displayName })
          .select(GOLFER_FIELDS)
          .single()
        if (error) throw error
        setSavedGolfers(current => [...current, data].sort(byName))
        return data
      },

      async removeGolfer(golfer) {
        const { error } = await supabase.from('saved_golfers').delete().eq('id', golfer.id)
        if (error) throw error
        setSavedGolfers(current => current.filter(g => g.id !== golfer.id))
      },

      async linkByCode(rawCode) {
        const me = requireUser()
        const code = rawCode.trim().toUpperCase().replace(/\s+/g, '')
        if (!code) throw new Error('Enter a golfer code.')
        const { data: linked, error: lookupError } = await supabase
          .from('profiles')
          .select('id, display_name, golfer_code')
          .eq('golfer_code', code)
          .maybeSingle()
        if (lookupError) throw lookupError
        if (!linked) throw new Error('No golfer found with that code.')
        if (linked.id === me.id) throw new Error('That’s your own code.')
        if (savedGolfers.some(g => g.linked_profile_id === linked.id)) throw new Error(`${linked.display_name} is already linked.`)
        const { data, error } = await supabase
          .from('saved_golfers')
          .insert({ owner_user_id: me.id, display_name: linked.display_name, linked_profile_id: linked.id })
          .select(GOLFER_FIELDS)
          .single()
        if (error) throw error
        setSavedGolfers(current => [...current, data].sort(byName))
        return data
      },

      async createSavedGroup(name, members) {
        const me = requireUser()
        const groupName = name.trim()
        if (!groupName) throw new Error('Give the group a name.')
        if (members.length < 2 || members.length > 4) throw new Error('Pick 2 to 4 golfers.')
        if (savedGroups.some(g => g.name.toLowerCase() === groupName.toLowerCase())) throw new Error('You already have a group with that name.')
        const { data: group, error } = await supabase
          .from('saved_groups')
          .insert({ owner_user_id: me.id, name: groupName })
          .select('id, name, created_at')
          .single()
        if (error) throw error
        const { error: membersError } = await supabase.from('saved_group_members').insert(
          members.map((m, index) => ({ group_id: group.id, display_name: m.display_name, profile_id: m.profile_id || null, member_order: index + 1 }))
        )
        if (membersError) {
          await supabase.from('saved_groups').delete().eq('id', group.id)
          throw membersError
        }
        setSavedGroups(await fetchSavedGroups(me.id))
      },

      async removeSavedGroup(group) {
        const { error } = await supabase.from('saved_groups').delete().eq('id', group.id)
        if (error) throw error
        setSavedGroups(current => current.filter(g => g.id !== group.id))
      },

      async createGolfGroup(name, profileIds) {
        const me = requireUser()
        const groupName = name.trim()
        if (!groupName) throw new Error('Give the group a name.')
        if (golfGroups.some(g => g.name.toLowerCase() === groupName.toLowerCase())) throw new Error('You already have a group with that name.')
        const memberIds = Array.from(new Set([me.id, ...profileIds]))
        const { data: group, error } = await supabase
          .from('golf_groups')
          .insert({ name: groupName, created_by: me.id })
          .select('id, name, created_by, created_at')
          .single()
        if (error) throw error
        const { error: membersError } = await supabase
          .from('golf_group_members')
          .insert(memberIds.map(profileId => ({ group_id: group.id, profile_id: profileId })))
        if (membersError) {
          await supabase.from('golf_groups').delete().eq('id', group.id)
          throw membersError
        }
        setGolfGroups(await fetchGolfGroups(me.id))
      },

      async removeGolfGroup(group) {
        if (group.created_by !== user?.id) throw new Error('Only the person who made this group can remove it.')
        const { error } = await supabase.from('golf_groups').delete().eq('id', group.id)
        if (error) throw error
        setGolfGroups(current => current.filter(g => g.id !== group.id))
      },

      async addGolfGroupMember(group, profileId) {
        if (group.created_by !== user?.id || group.members.some(m => m.profile_id === profileId)) return
        const { error } = await supabase.from('golf_group_members').insert({ group_id: group.id, profile_id: profileId })
        if (error) throw error
        setGolfGroups(await fetchGolfGroups(user.id))
      },

      async removeGolfGroupMember(group, profileId) {
        if (group.created_by !== user?.id || profileId === group.created_by) return
        const { error } = await supabase.from('golf_group_members').delete().eq('group_id', group.id).eq('profile_id', profileId)
        if (error) throw error
        setGolfGroups(await fetchGolfGroups(user.id))
      },

      // Required by Apple for any app that creates accounts. Removes the
      // profile, the golfer lists it owns and the login's email, then signs
      // this phone out.
      async deleteProfile() {
        requireUser()
        await login.deleteAccount()
        await loadFor(null)
        setOpening('login')
      }
    }
  }, [user, profile, savedGolfers, savedGroups, golfGroups, loadFor])

  // People you can put in a round: you, then saved golfers.
  const golferChoices = useMemo(() => {
    const choices = []
    if (profile) choices.push({ key: `profile:${profile.id}`, display_name: profile.display_name, profile_id: profile.id, label: 'You' })
    savedGolfers.forEach(g =>
      choices.push({
        key: g.linked_profile_id ? `profile:${g.linked_profile_id}` : `guest:${g.id}`,
        display_name: g.display_name,
        profile_id: g.linked_profile_id || null,
        label: g.linked_profile_id ? 'Linked' : 'Guest'
      })
    )
    return choices
  }, [profile, savedGolfers])

  const loggedIn = Boolean(user && !user.is_anonymous)
  const asksToLogIn = opening === 'login' && !loggedIn && !pendingName
  const value = { ready, opening, asksToLogIn, user, loggedIn, pendingName, profile, savedGolfers, savedGroups, golfGroups, golferChoices, ...actions }
  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>
}
