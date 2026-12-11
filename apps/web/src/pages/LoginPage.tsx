import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Show, SignIn } from '@clerk/react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, Loader2 } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  NotelooLogo,
} from '@noteloo/ui';
import { useNotelooAuth } from '../lib/authProvider.js';

const LoginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  displayName: z.string().optional(),
});

type LoginValues = z.infer<typeof LoginSchema>;

export function LoginPage(): React.JSX.Element {
  const { mode, isSignedIn, isLoaded, devLogin } = useNotelooAuth();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      navigate('/dashboard', { replace: true });
    }
  }, [isLoaded, isSignedIn, navigate]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { email: 'creator@noteloo.com', displayName: 'Studio Creator' },
  });

  const onSubmit = async (values: LoginValues) => {
    setErrorMsg(null);
    try {
      await devLogin(values.email, values.displayName);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in');
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-4 py-12">
      <div className="mb-8 flex flex-col items-center text-center">
        <NotelooLogo size="lg" />
        <p className="mt-2 text-xs text-[#A1A1AA]">Make Every Note a Little Magic.</p>
      </div>

      {mode === 'clerk' ? (
        !isLoaded ? (
          <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading authentication...
          </div>
        ) : (
          <Show when="signed-out">
            <SignIn
              routing="path"
              path="/login"
              signUpUrl="/signup"
              fallbackRedirectUrl="/dashboard"
            />
          </Show>
        )
      ) : (
        <Card className="w-full max-w-md border-[#292933] bg-[#121216]">
          <CardHeader>
            <CardTitle>Sign in to Noteloo Studio</CardTitle>
            <CardDescription>
              Access your piano visualization workspace, MIDI performances, and presets.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="login-email">Email</Label>
                <Input
                  id="login-email"
                  type="email"
                  placeholder="you@studio.com"
                  {...register('email')}
                />
                {errors.email && (
                  <p className="text-[11px] text-[#EF4444]">{errors.email.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="login-name">Creator Name</Label>
                <Input
                  id="login-name"
                  type="text"
                  placeholder="Your studio name"
                  {...register('displayName')}
                />
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                  {errorMsg}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Enter Studio
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </form>

            <div className="mt-5 border-t border-[#292933] pt-4 text-center text-xs text-[#A1A1AA]">
              New to Noteloo?{' '}
              <Link to="/signup" className="font-medium text-[#8B5CF6] hover:text-[#A78BFA]">
                Create studio account
              </Link>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
