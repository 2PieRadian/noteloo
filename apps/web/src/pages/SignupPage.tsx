import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Show, SignUp } from '@clerk/react';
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

const SignupSchema = z.object({
  displayName: z.string().min(2, 'Enter your creator name'),
  email: z.string().email('Enter a valid email address'),
});

type SignupValues = z.infer<typeof SignupSchema>;

export function SignupPage(): React.JSX.Element {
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
  } = useForm<SignupValues>({
    resolver: zodResolver(SignupSchema),
    defaultValues: { displayName: '', email: '' },
  });

  const onSubmit = async (values: SignupValues) => {
    setErrorMsg(null);
    try {
      await devLogin(values.email, values.displayName);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create account');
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
            <SignUp
              routing="path"
              path="/signup"
              signInUrl="/login"
              fallbackRedirectUrl="/dashboard"
            />
          </Show>
        )
      ) : (
        <Card className="w-full max-w-md border-[#292933] bg-[#121216]">
          <CardHeader>
            <CardTitle>Create your Noteloo Studio</CardTitle>
            <CardDescription>
              Start crafting 3D piano visualizations and cinematic music videos.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="signup-name">Creator Name</Label>
                <Input
                  id="signup-name"
                  type="text"
                  placeholder="Aria Vance"
                  {...register('displayName')}
                />
                {errors.displayName && (
                  <p className="text-[11px] text-[#EF4444]">{errors.displayName.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="signup-email">Email</Label>
                <Input
                  id="signup-email"
                  type="email"
                  placeholder="aria@noteloo.com"
                  {...register('email')}
                />
                {errors.email && (
                  <p className="text-[11px] text-[#EF4444]">{errors.email.message}</p>
                )}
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
                    Launch Workspace
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </form>

            <div className="mt-5 border-t border-[#292933] pt-4 text-center text-xs text-[#A1A1AA]">
              Already have an account?{' '}
              <Link to="/login" className="font-medium text-[#8B5CF6] hover:text-[#A78BFA]">
                Sign in
              </Link>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
