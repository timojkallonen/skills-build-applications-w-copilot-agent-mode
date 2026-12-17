import { Activity, Team, User, Workout } from '../models/index.js';
import mongoose from 'mongoose';

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!isRecord(input)) throw httpError(400, 'Activity data is required');

  const { userId, teamId, type, minutes } = input;
  if (
    typeof userId !== 'string'
    || typeof teamId !== 'string'
    || typeof type !== 'string'
    || type.trim() === ''
    || typeof minutes !== 'number'
    || !Number.isFinite(minutes)
    || minutes < 1
  ) {
    throw httpError(400, 'Valid userId, teamId, type, and minutes are required');
  }
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(teamId)) {
    throw httpError(400, 'Invalid user or team ID');
  }

  const [user, team] = await Promise.all([
    User.findById(userId).lean(),
    Team.findById(teamId).lean(),
  ]);
  if (!user || !team) throw httpError(404, 'User or team not found');

  const activity = await Activity.create({
    user: userId,
    team: teamId,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
  return activity.toObject();
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!isRecord(input)) throw httpError(400, 'Team data is required');

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const mascot = typeof input.mascot === 'string' ? input.mascot.trim() : '';
  if (!name) throw httpError(400, 'Team name is required');
  if (!mascot) throw httpError(400, 'Team mascot is required');

  const rawMembers = input.members === undefined ? [] : input.members;
  if (!Array.isArray(rawMembers)) throw httpError(400, 'Team members must be an array');

  const memberIds = [...new Set(rawMembers
    .filter((member): member is string => typeof member === 'string'))];
  if (memberIds.length !== rawMembers.length || memberIds.some((memberId) => !mongoose.isValidObjectId(memberId))) {
    throw httpError(400, 'Team member IDs must be valid ObjectIds');
  }
  if (memberIds.length > 0) {
    const memberCount = await User.countDocuments({ _id: { $in: memberIds } });
    if (memberCount !== memberIds.length) throw httpError(404, 'One or more team members were not found');
  }

  const team = await Team.create({ name, mascot, members: memberIds });
  return team.toObject();
}

export async function getLeaderboard() {
  const totals = await Activity.aggregate<{ _id: mongoose.Types.ObjectId; totalPoints: number }>([
    { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
  ]);
  if (totals.length === 0) return [];

  const teamIds = totals.map((entry) => entry._id);
  const teams = await Team.find({ _id: { $in: teamIds } }).lean();
  const teamNames = new Map(teams.map((team) => [team._id.toString(), team.name]));

  return totals
    .map((entry) => ({
      teamName: teamNames.get(entry._id.toString()) ?? 'Unknown team',
      totalPoints: entry.totalPoints,
    }))
    .sort((left, right) => right.totalPoints - left.totalPoints
      || left.teamName.localeCompare(right.teamName))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export async function suggestWorkouts(userEmail: string) {
  const email = decodeURIComponent(userEmail).trim().toLowerCase();
  const user = await User.findOne({ email }).lean();
  if (!user) throw httpError(404, 'User not found');

  const recentActivities = await Activity.find({ user: user._id })
    .sort({ occurredAt: -1 })
    .limit(5)
    .lean();
  const recentTypes = recentActivities
    .map((activity) => activity.type)
    .filter((type): type is string => typeof type === 'string');
  const goal = typeof user.fitnessGoal === 'string' ? user.fitnessGoal.toLowerCase() : '';

  const workouts = await Workout.find().lean();
  const focusForActivity = (type: string) => {
    if (type === 'run' || type === 'cycle' || type === 'walk') return 'endurance';
    if (type === 'strength' || type === 'lifting') return 'strength';
    return type;
  };
  const preferredFocuses = [
    ...recentTypes.map(focusForActivity),
    goal,
  ].filter((focus, index, all) => focus.length > 0 && all.indexOf(focus) === index);

  const ranked = workouts.map((workout) => {
    const focus = workout.focus.toLowerCase();
    const rank = preferredFocuses.indexOf(focus);
    const recentType = recentTypes.find((type) => focusForActivity(type) === focus);
    const reason = recentType
      ? `Based on your recent ${recentType} activity.`
      : goal === focus
        ? `Matches your ${goal} fitness goal.`
        : 'Matches your activity profile.';
    return {
      ...workout,
      reason,
      _rank: rank === -1 ? Number.MAX_SAFE_INTEGER : rank,
    };
  }).sort((left, right) => left._rank - right._rank
    || left.title.localeCompare(right.title));

  return ranked.map(({ _rank, ...workout }) => workout);
}

export { User };
