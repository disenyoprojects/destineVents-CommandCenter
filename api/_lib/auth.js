// Who is calling a serverless function, and are they allowed to?
//
// The browser proves who it is with the signed-in user's Supabase token (sent
// as "Authorization: Bearer …", see callAdminApi in shared/core/userService.ts).
// The role is then re-read from intern_users with the service-role key — never
// taken from the request, which the caller controls.
//
// Files under api/_lib start with an underscore, so Vercel does not deploy
// them as endpoints of their own.
const { createClient } = require('@supabase/supabase-js');

// Roles that work in HQ (config/roles.ts HQ_ROLES). Kept here rather than
// imported because serverless functions are bundled on their own.
const HQ_ROLES = ['admin', 'finance_officer', 'external_accountant', 'team_staff', 'freelancer'];

function bearerToken(req) {
  const header = req?.headers?.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

// Resolves to { admin, userId, role } when the caller is signed in with one of
// `allowedRoles`, or { status, error } to send straight back. `admin` is a
// service-role client the handler can keep using.
async function requireRole(req, allowedRoles) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return { status: 503, error: 'Database service is not configured.' };
  }

  const token = bearerToken(req);
  if (!token) return { status: 401, error: 'Sign in to do this.' };

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) {
      return { status: 401, error: 'Your session has expired. Please sign in again.' };
    }
    const { data: profile } = await admin
      .from('intern_users')
      .select('role')
      .eq('id', data.user.id)
      .single();
    if (!profile || !allowedRoles.includes(profile.role)) {
      return { status: 403, error: 'You do not have permission to do this.' };
    }
    return { admin, userId: data.user.id, role: profile.role };
  } catch {
    return { status: 401, error: 'Could not verify your session.' };
  }
}

module.exports = { requireRole, bearerToken, HQ_ROLES };
